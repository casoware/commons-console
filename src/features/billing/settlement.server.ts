import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import {
	bankAccounts,
	journalEntries,
	journalLines,
	ledgerAccounts,
	postingMappings,
} from "#/db/schema";
import type { LineInput } from "#/features/accounting/journal";
import { postEntry, reverseEntry } from "#/features/accounting/journal.server";
import { type Actor as Officer, under } from "../access/access-sql.server";
import { releaseBankLines } from "../accounting/corrections.server";
import { shareFee } from "../accounting/fees";
import { feesOf, linkFees } from "../accounting/fees.server";
import { firstOpenDay } from "../accounting/fiscal";
import type { Poster as Actor } from "../accounting/poster.server";
import { closedRanges } from "../accounting/setup.server";
import {
	authorize,
	balances,
	fingerprint,
	lockBilling,
	logChange,
	policy,
	recipient,
	type Tx,
} from "./context.server";
import {
	allocate,
	type Change,
	type PaymentInput,
	requireBilling,
	total,
} from "./model";
import { allocations, deposits, receipts } from "./schema";

async function available(
	tx: Tx,
	allowed: SQL<boolean>,
	input: { fundId: string; payerId: string; propertyId?: string | null },
) {
	const [row] = await tx
		.select({ cents: sql<string>`coalesce(sum(${receipts.creditDelta}),0)` })
		.from(receipts)
		.where(
			and(
				allowed,
				isNull(receipts.reversalId),
				eq(receipts.fundId, input.fundId),
				eq(receipts.payerId, input.payerId),
				input.propertyId
					? eq(receipts.propertyId, input.propertyId)
					: isNull(receipts.propertyId),
			),
		);
	return Number(row.cents);
}

// A remapping cannot silently move an existing receivable or held check to
// another control. Require review before settling across a changed control.
async function checkControl(
	tx: Tx,
	allowed: SQL<boolean>,
	entries: string[],
	purpose: "receivables" | "undeposited",
) {
	if (!entries.length) return;
	const linked = await tx
		.select({ entry: journalLines.entryId })
		.from(journalLines)
		.innerJoin(
			postingMappings,
			and(
				eq(postingMappings.fundId, journalLines.fundId),
				eq(postingMappings.accountId, journalLines.accountId),
				eq(postingMappings.purpose, purpose),
			),
		)
		.where(
			and(
				allowed,
				eq(journalLines.purpose, purpose),
				inArray(journalLines.entryId, entries),
			),
		);
	requireBilling(
		new Set(linked.map((r) => r.entry)).size === entries.length,
		"The control account changed. Review its mapping before settlement.",
	);
}
const correction = (kind: PaymentInput["kind"]) =>
	["writeoff", "credit", "adjustment", "refund"].includes(kind);

// Use a stable payment ID for every retry. Provider callers must independently
// verify settlement and authorize the source before calling this transaction.
export async function allocateReceipt(
	tx: Tx,
	actor: Actor,
	input: PaymentInput,
) {
	actor = under(
		actor,
		correction(input.kind) ? "accounting.correct" : "accounting.post",
	);
	const allowed = authorize(actor, correction(input.kind) ? "correct" : "post");
	const settings = await lockBilling(tx, allowed);
	const digest = fingerprint(input);
	const [existing] = await tx
		.select()
		.from(receipts)
		.where(and(allowed, eq(receipts.id, input.id)));
	if (existing) {
		requireBilling(
			existing.fingerprint === digest,
			"This receipt already has a different allocation.",
		);
		return existing.id;
	}
	const current = await policy(tx, allowed);
	requireBilling(
		current,
		"Confirm the payment policy before recording a receipt.",
	);
	const { receivedOn } = input;
	requireBilling(
		Number.isSafeInteger(input.amount) &&
			input.amount > 0 &&
			receivedOn <= settings.today,
		"Check the amount and received date.",
	);
	// Without any open day the journal refuses the received one.
	const postedOn =
		input.postedOn ??
		firstOpenDay(receivedOn, await closedRanges(tx, allowed), settings.today) ??
		receivedOn;
	requireBilling(
		postedOn >= receivedOn && postedOn <= settings.today,
		`Choose a posting date from ${receivedOn} through today.`,
	);
	const payer = await recipient(tx, allowed, input.payerId, input.propertyId);
	const fundId = input.fundId;
	const { kind, amount, propertyId } = input;
	const targetRows = await balances(tx, allowed, input.invoiceIds);
	const targets = input.invoiceIds.flatMap((id) => {
		const invoice = targetRows.find((row) => row.id === id);
		requireBilling(
			invoice?.entryId &&
				!invoice.voidEntryId &&
				invoice.fundId === fundId &&
				invoice.propertyId === (propertyId ?? null),
			"Select issued invoices for one property and fund.",
		);
		return invoice.installments;
	});
	await checkControl(
		tx,
		allowed,
		targetRows.flatMap((row) => (row.entryId ? [row.entryId] : [])),
		"receivables",
	);
	const spendsCredit = kind === "apply" || kind === "refund";
	if (spendsCredit)
		requireBilling(
			(await available(tx, allowed, input)) >= amount,
			"Insufficient unapplied credit.",
		);
	requireBilling(
		kind !== "refund" || !input.invoiceIds.length,
		"Refunds draw from unapplied credit only.",
	);
	const { applied, excess } = allocate(
		amount,
		targets,
		kind === "provider"
			? { ...current.settings, partial: true }
			: current.settings,
		input.shares,
	);
	if (kind === "apply" || (correction(kind) && kind !== "refund"))
		requireBilling(!excess, "Choose invoices with enough open balance.");
	const creditDelta = spendsCredit ? -amount : excess;
	const dimensions = { fundId, payerId: payer.id, propertyId };
	const debit: LineInput = { ...dimensions, side: "debit", cents: amount };
	const lines: LineInput[] = [];
	if (spendsCredit) lines.push({ ...debit, purpose: "unapplied" });
	else if (correction(kind)) {
		requireBilling(input.accountId, "Choose an income or expense offset.");
		const [offset] = await tx
			.select()
			.from(ledgerAccounts)
			.where(
				and(
					allowed,
					eq(ledgerAccounts.id, input.accountId),
					inArray(ledgerAccounts.kind, ["income", "expense"]),
					eq(ledgerAccounts.active, true),
				),
			);
		requireBilling(offset, "Choose an active income or expense offset.");
		lines.push({ ...debit, accountId: offset.id });
	} else
		lines.push({
			...debit,
			purpose: kind === "provider" ? "clearing" : "undeposited",
		});
	if (kind === "refund") {
		requireBilling(
			input.accountId,
			"Choose the cash account used for the refund.",
		);
		const [bank] = await tx
			.select()
			.from(bankAccounts)
			.where(and(allowed, eq(bankAccounts.accountId, input.accountId)));
		requireBilling(bank, "Choose a registered bank account.");
		lines.push({
			...dimensions,
			accountId: bank.accountId,
			side: "credit",
			cents: amount,
		});
	} else {
		for (const row of targetRows) {
			const cents = total(
				applied
					.filter((line) => line.invoiceId === row.id)
					.map((line) => line.cents),
			);
			if (cents)
				lines.push({
					...dimensions,
					payerId: row.payerId,
					purpose: "receivables",
					side: "credit",
					cents,
				});
		}
		if (excess)
			lines.push({
				...dimensions,
				purpose: "unapplied",
				side: "credit",
				cents: excess,
			});
	}
	const entry = await postEntry(tx, actor, {
		kind: correction(kind) ? "adjustment" : "source",
		sourceType: "receipt",
		sourceId: input.id,
		accountingDate: postedOn,
		paymentDate: receivedOn,
		reference: input.reference,
		currency: "USD",
		lines,
	});
	const result =
		await tx.execute(sql`insert into ${receipts} (id,fund_id,property_id,payer_id,kind,reference,received_on,amount,credit_delta,payer,fingerprint,entry_id,actor_id,office_id)
 select ${input.id},${fundId},${propertyId ?? null},${payer.id},${kind},${input.reference},${receivedOn},${amount},${creditDelta},${JSON.stringify(payer)}::jsonb,${digest},${entry.id},${actor.userId},${actor.officeId ?? null}
 where ${allowed} on conflict do nothing`);
	requireBilling(
		result.rowCount,
		"Check for a duplicate check number, payer and date.",
	);
	if (applied.length) {
		const inserted =
			await tx.execute(sql`insert into ${allocations} (receipt_id,invoice_id,position,cents)
 select ${input.id},r."invoiceId",r.position,r.cents from jsonb_to_recordset(${JSON.stringify(applied)}::jsonb) as r("invoiceId" uuid,position integer,cents bigint) where ${allowed}`);
		requireBilling(inserted.rowCount === applied.length);
	}
	await logChange(tx, actor, "receipt", input.id, "post", {
		entryId: entry.id,
	});
	return input.id;
}

/** The accounting dates of entries. Posted entries never change theirs. */
async function postedDays(tx: Tx, allowed: SQL<boolean>, ids: string[]) {
	const rows = await tx
		.select({ id: journalEntries.id, day: journalEntries.accountingDate })
		.from(journalEntries)
		.where(and(allowed, inArray(journalEntries.id, ids)));
	return new Map(rows.map((row) => [row.id, row.day]));
}
const latest = (days: Iterable<string>) =>
	[...days].reduce((a, b) => (a > b ? a : b), "");

// The day the association got the money was entered wrong. Nothing posts: the
// entry keeps its own date, which cannot come before the money did.
export async function redateReceipt(
	tx: Tx,
	actor: Officer,
	input: Extract<Change, { action: "redate" }>,
) {
	actor = under(actor, "accounting.correct");
	const allowed = authorize(actor, "correct");
	await lockBilling(tx, allowed);
	const [row] = await tx
		.select()
		.from(receipts)
		.where(and(allowed, eq(receipts.id, input.id)))
		.for("update");
	requireBilling(
		row &&
			!row.reversalId &&
			!row.imported &&
			["check", "cash", "external", "provider"].includes(row.kind),
	);
	const posted = (await postedDays(tx, allowed, [row.entryId])).get(
		row.entryId,
	);
	requireBilling(
		posted && input.receivedOn <= posted,
		`This payment posted on ${posted}. To say that it came later, reverse it and record it again.`,
	);
	if (row.receivedOn === input.receivedOn) return;
	if (row.kind === "check") {
		const [same] = await tx
			.select({ id: receipts.id })
			.from(receipts)
			.where(
				and(
					allowed,
					eq(receipts.kind, "check"),
					isNull(receipts.reversalId),
					eq(receipts.payerId, row.payerId),
					eq(receipts.reference, row.reference),
					eq(receipts.receivedOn, input.receivedOn),
				),
			);
		requireBilling(
			!same,
			"Check for a duplicate check number, payer and date.",
		);
	}
	const [saved] = await tx
		.update(receipts)
		.set({ receivedOn: input.receivedOn })
		.where(and(allowed, eq(receipts.id, row.id), isNull(receipts.reversalId)))
		.returning({ id: receipts.id });
	requireBilling(saved);
	await logChange(tx, actor, "receipt", row.id, "redate", {
		previous: row.receivedOn,
		receivedOn: input.receivedOn,
		reason: input.reason,
	});
}

// Takes off a charge what payments paid on it, before the charge is voided. The
// money becomes credit of its payer for the same home and fund. A write-off was
// no money, so it is reversed instead.
export async function freePayments(
	tx: Tx,
	actor: Actor,
	charge: {
		id: string;
		payerId: string;
		entryId: string;
		displayNumber: string;
	},
	day: string,
	reason: string,
) {
	actor = under(actor, "accounting.correct");
	const allowed = authorize(actor, "correct");
	const paid = await tx
		.select({
			receipt: receipts,
			position: allocations.position,
			cents: allocations.cents,
			only: sql<boolean>`not exists(select 1 from receipt_allocation o where o.receipt_id=${receipts.id} and o.invoice_id<>${charge.id})`,
		})
		.from(allocations)
		.innerJoin(receipts, eq(receipts.id, allocations.receiptId))
		.where(
			and(
				allowed,
				eq(allocations.invoiceId, charge.id),
				isNull(receipts.reversalId),
			),
		)
		.orderBy(receipts.createdAt, receipts.id, allocations.position);
	if (!paid.length) return 0;
	await checkControl(tx, allowed, [charge.entryId], "receivables");
	const days = await postedDays(
		tx,
		allowed,
		paid.map((row) => row.receipt.entryId),
	);
	requireBilling(
		latest(days.values()) <= day,
		"A payment on this charge posts later than today.",
	);
	let freed = 0;
	for (const id of new Set(paid.map((row) => row.receipt.id))) {
		const parts = paid.filter((row) => row.receipt.id === id);
		const [{ receipt: from, only }] = parts;
		if (["writeoff", "credit", "adjustment"].includes(from.kind)) {
			requireBilling(
				only,
				`“${from.reference}” also covers other invoices. Reverse it in Payments first.`,
			);
			await reverseReceipt(tx, actor, {
				action: "reverse",
				id,
				accountingDate: day,
				reason,
			});
			continue;
		}
		const cents = total(parts.map((part) => part.cents));
		const credit = randomUUID();
		const dimensions = {
			fundId: from.fundId,
			propertyId: from.propertyId ?? undefined,
			cents,
		};
		const entry = await postEntry(tx, actor, {
			kind: "adjustment",
			sourceType: "receipt",
			sourceId: credit,
			accountingDate: day,
			reference: reason,
			currency: "USD",
			lines: [
				{
					...dimensions,
					payerId: charge.payerId,
					side: "debit",
					purpose: "receivables",
				},
				{
					...dimensions,
					payerId: from.payerId,
					side: "credit",
					purpose: "unapplied",
				},
			],
		});
		const saved =
			await tx.execute(sql`insert into ${receipts} (id,fund_id,property_id,payer_id,kind,reference,received_on,amount,credit_delta,payer,fingerprint,entry_id,actor_id,office_id,freed_from)
 select ${credit},${from.fundId},${from.propertyId},${from.payerId},'freed',${`${charge.displayNumber} · ${from.reference}`.slice(0, 160)},${day},${cents},${cents},${JSON.stringify(from.payer)}::jsonb,${fingerprint({ charge: charge.id, from: id })},${entry.id},${actor.userId},${actor.officeId ?? null},${id} where ${allowed}`);
		requireBilling(saved.rowCount);
		const moved =
			await tx.execute(sql`insert into ${allocations} (receipt_id,invoice_id,position,cents)
 select ${credit},${charge.id},r.position,-r.cents from jsonb_to_recordset(${JSON.stringify(parts.map(({ position, cents }) => ({ position, cents })))}::jsonb) as r(position integer,cents bigint) where ${allowed}`);
		requireBilling(moved.rowCount === parts.length);
		await logChange(tx, actor, "receipt", credit, "free", {
			entryId: entry.id,
			from: id,
			invoiceId: charge.id,
		});
		freed += cents;
	}
	return freed;
}

async function depositFee(tx: Tx, allowed: SQL<boolean>, entryId: string) {
	const lines = await tx
		.select({ id: journalLines.id })
		.from(journalLines)
		.where(and(allowed, eq(journalLines.entryId, entryId)));
	const fees = await feesOf(
		tx,
		allowed,
		lines.map((l) => l.id),
	);
	// A fee matched to the bank later has an entry of its own.
	return total([...fees.values()].map((f) => f.within));
}

export async function deposit(
	tx: Tx,
	actor: Actor,
	input: Extract<Change, { action: "deposit" }>,
) {
	actor = under(actor, "accounting.post");
	const allowed = authorize(actor, "post");
	const settings = await lockBilling(tx, allowed);
	const [bank] = await tx
		.select()
		.from(bankAccounts)
		.where(and(allowed, eq(bankAccounts.id, input.bankId)));
	const rows = await tx
		.select()
		.from(receipts)
		.where(and(allowed, inArray(receipts.id, input.receiptIds)))
		.orderBy(receipts.id)
		.for("update");
	requireBilling(bank && rows.length === input.receiptIds.length);
	const [batch] = await tx
		.select()
		.from(deposits)
		.where(and(allowed, eq(deposits.id, input.id)));
	const fee = input.feeCents ?? 0;
	if (batch) {
		const all = await tx
			.select()
			.from(receipts)
			.where(and(allowed, eq(receipts.depositId, input.id)));
		requireBilling(
			rows.every((r) => r.depositId === input.id) &&
				all.length === rows.length &&
				batch.reference === input.reference &&
				batch.depositedOn === input.depositedOn &&
				batch.bankId === input.bankId &&
				(await depositFee(tx, allowed, batch.entryId)) === fee,
		);
		return;
	}
	requireBilling(
		input.depositedOn <= String(settings.today) &&
			rows.every(
				(row) =>
					["check", "cash", "external"].includes(row.kind) &&
					!row.imported &&
					!row.depositId &&
					!row.reversalId,
			),
		"Check deposit date, prior deposits and returns.",
	);
	// Before that the ledger does not hold the payments yet.
	const held = latest(
		(
			await postedDays(
				tx,
				allowed,
				rows.map((row) => row.entryId),
			)
		).values(),
	);
	requireBilling(
		held <= input.depositedOn,
		`A payment in this deposit posted on ${held}. Choose that day or a later one.`,
	);
	await checkControl(
		tx,
		allowed,
		rows.map((row) => row.entryId),
		"undeposited",
	);
	const funds = [...new Set(rows.map((row) => row.fundId))].map((fundId) => ({
		fundId,
		cents: total(
			rows.filter((r) => r.fundId === fundId).map((row) => row.amount),
		),
	}));
	// Each fund bears the fee of its own payments.
	const kept = shareFee(
		fee,
		funds.map((r) => r.cents),
	);
	requireBilling(
		funds.every((r, i) => r.cents > kept[i]),
		"The processing fee must be less than the payments of each fund.",
	);
	const lines = funds.flatMap(({ fundId, cents }, i): LineInput[] => [
		{
			fundId,
			cents: cents - kept[i],
			side: "debit",
			accountId: bank.accountId,
		},
		...(kept[i]
			? [
					{
						fundId,
						cents: kept[i],
						side: "debit" as const,
						purpose: "processorFees" as const,
					},
				]
			: []),
		{ fundId, cents, side: "credit", purpose: "undeposited" },
	]);
	const entry = await postEntry(tx, actor, {
		kind: "source",
		sourceType: "deposit",
		sourceId: input.id,
		accountingDate: input.depositedOn,
		reference: input.reference,
		currency: "USD",
		lines,
	});
	await linkFees(
		tx,
		allowed,
		funds.flatMap(({ fundId }, i) =>
			kept[i]
				? [
						{
							deposit: entry.id,
							account: bank.accountId,
							fund: fundId,
							entry: entry.id,
							cents: kept[i],
						},
					]
				: [],
		),
	);
	const result =
		await tx.execute(sql`insert into ${deposits} (id,bank_id,deposited_on,reference,total_cents,entry_id,actor_id,office_id)
 select ${input.id},${bank.id},${input.depositedOn},${input.reference},${total(rows.map((r) => r.amount))},${entry.id},${actor.userId},${actor.officeId ?? null} where ${allowed}`);
	requireBilling(result.rowCount);
	const updated = await tx
		.update(receipts)
		.set({ depositId: input.id })
		.where(
			and(
				allowed,
				inArray(receipts.id, input.receiptIds),
				isNull(receipts.depositId),
			),
		);
	requireBilling(updated.rowCount === rows.length);
	await logChange(tx, actor, "deposit", input.id, "record", {
		entryId: entry.id,
	});
}

// The batch was recorded in error. Its checks become undeposited again. Any
// return recorded against the batch goes with it, because that movement only
// offsets this deposit. The receipt of a returned check stays reversed.
export async function reverseDeposit(
	tx: Tx,
	actor: Officer,
	input: Extract<Change, { action: "undeposit" }>,
) {
	actor = under(actor, "accounting.correct");
	const allowed = authorize(actor, "correct");
	const settings = await lockBilling(tx, allowed);
	const { accountingDate, reason: reference } = input;
	const [batch] = await tx
		.select()
		.from(deposits)
		.where(and(allowed, eq(deposits.id, input.id)))
		.for("update");
	requireBilling(batch);
	requireBilling(!batch.reversalId, "This deposit is already reversed.");
	const held = await tx
		.select({
			id: receipts.id,
			returnId: receipts.returnId,
			returnedOn: journalEntries.accountingDate,
		})
		.from(receipts)
		.leftJoin(journalEntries, eq(journalEntries.id, receipts.returnId))
		.where(and(allowed, eq(receipts.depositId, batch.id)))
		.orderBy(receipts.id);
	const earliest = held.reduce(
		(day, row) =>
			row.returnedOn && row.returnedOn > day ? row.returnedOn : day,
		batch.depositedOn,
	);
	requireBilling(
		accountingDate >= earliest && accountingDate <= String(settings.today),
		`Choose an accounting date from ${earliest} through today.`,
	);
	await releaseBankLines(tx, actor, batch.entryId, "deposit");
	const reversal = await reverseEntry(
		tx,
		actor,
		{ entryId: batch.entryId, accountingDate, reference },
		"deposit",
	);
	for (const { returnId } of held)
		if (returnId) {
			await releaseBankLines(tx, actor, returnId, "returned check");
			await reverseEntry(
				tx,
				actor,
				{ entryId: returnId, accountingDate, reference },
				"returned",
			);
		}
	const ids = held.map((row) => row.id);
	const released = await tx
		.update(receipts)
		.set({ depositId: null })
		.where(and(allowed, eq(receipts.depositId, batch.id)));
	const saved = await tx
		.update(deposits)
		.set({ reversalId: reversal.id, reversedReceipts: ids })
		.where(
			and(allowed, eq(deposits.id, batch.id), isNull(deposits.reversalId)),
		);
	requireBilling(released.rowCount === ids.length && saved.rowCount);
	await logChange(tx, actor, "deposit", batch.id, "reverse", {
		entryId: reversal.id,
	});
}

// A returned check is its own event. The bank took back money it had credited,
// so the deposit stands and the return posts beside it.
export async function reverseReceipt(
	tx: Tx,
	actor: Actor,
	input: Extract<Change, { action: "reverse" | "returned" }>,
	verifiedProvider = false,
) {
	actor = under(actor, "accounting.correct");
	const allowed = authorize(actor, "correct");
	await lockBilling(tx, allowed);
	const [row] = await tx
		.select()
		.from(receipts)
		.where(and(allowed, eq(receipts.id, input.id)))
		.for("update");
	requireBilling(row);
	requireBilling(
		row.kind !== "provider" || verifiedProvider,
		"Provider receipts require a verified linked correction.",
	);
	if (row.reversalId) return;
	requireBilling(
		row.kind !== "freed",
		"This credit comes from a late charge that was removed. Reverse the payment itself instead.",
	);
	const returned = input.action === "returned";
	requireBilling(
		!returned || row.depositId,
		"Only a deposited payment can be returned. Reverse it instead.",
	);
	requireBilling(
		returned || !row.depositId,
		"This payment was deposited. Record it as returned by the bank. If it was entered in error, reverse its deposit first.",
	);
	// What a removed late charge gave back goes with the payment it came from.
	const freed = await tx
		.select()
		.from(receipts)
		.where(
			and(allowed, eq(receipts.freedFrom, row.id), isNull(receipts.reversalId)),
		)
		.orderBy(receipts.id);
	requireBilling(
		total([row, ...freed].map((r) => r.creditDelta)) <=
			(await available(tx, allowed, row)),
		"Reverse the application of this credit first.",
	);
	const posted = latest(
		(
			await postedDays(
				tx,
				allowed,
				[row, ...freed].map((r) => r.entryId),
			)
		).values(),
	);
	requireBilling(
		input.accountingDate >= posted,
		`Choose a date from ${posted} on, when this posted.`,
	);
	for (const credit of freed) {
		const undone = await reverseEntry(
			tx,
			actor,
			{
				entryId: credit.entryId,
				accountingDate: input.accountingDate,
				reference: input.reason,
			},
			"receipt",
		);
		await tx
			.update(receipts)
			.set({ reversalId: undone.id, reason: input.reason })
			.where(and(allowed, eq(receipts.id, credit.id)));
		await logChange(tx, actor, "receipt", credit.id, "reverse", {
			entryId: undone.id,
		});
	}
	// Of all receipts, only a refund posts to a bank register.
	if (row.kind === "refund" && "sessionId" in actor)
		await releaseBankLines(tx, actor, row.entryId, "refund");
	const reversal = await reverseEntry(
		tx,
		actor,
		{
			entryId: row.entryId,
			accountingDate: input.accountingDate,
			reference: input.reason,
		},
		"receipt",
	);
	let returnId: string | undefined;
	if (row.depositId) {
		await checkControl(tx, allowed, [row.entryId], "undeposited");
		const [batch] = await tx
			.select({ account: bankAccounts.accountId, date: deposits.depositedOn })
			.from(deposits)
			.innerJoin(bankAccounts, eq(deposits.bankId, bankAccounts.id))
			.where(and(allowed, eq(deposits.id, row.depositId)));
		requireBilling(
			batch && batch.date <= input.accountingDate,
			"Return date precedes the deposit.",
		);
		const dimensions = { fundId: row.fundId, cents: row.amount };
		const entry = await postEntry(tx, actor, {
			kind: "adjustment",
			sourceType: "returned",
			sourceId: row.id,
			accountingDate: input.accountingDate,
			reference: input.reason,
			currency: "USD",
			lines: [
				{ ...dimensions, side: "credit", accountId: batch.account },
				{ ...dimensions, side: "debit", purpose: "undeposited" },
			],
		});
		returnId = entry.id;
	}
	const [updated] = await tx
		.update(receipts)
		.set({ reversalId: reversal.id, reason: input.reason, returnId })
		.where(and(allowed, eq(receipts.id, row.id)))
		.returning({ id: receipts.id });
	requireBilling(updated);
	await logChange(tx, actor, "receipt", input.id, input.action, {
		entryId: reversal.id,
	});
}
