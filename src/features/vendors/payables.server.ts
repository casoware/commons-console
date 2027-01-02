import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull, or, type SQL, sql } from "drizzle-orm";
import {
	payableAuthority as authority,
	bankAccounts,
	payables as bills,
	vendorConflicts as conflicts,
	payableCredits as credits,
	payableHistory as events,
	funds,
	accessGrants as grants,
	ledgerAccounts,
	payablePayments as payments,
	user,
	vendors,
} from "#/db/schema";
import { type Actor, assigned, under } from "../access/access-sql.server";
import { releaseBankLines } from "../accounting/corrections.server";
import {
	postApproved,
	postEntry,
	reverseEntry,
} from "../accounting/journal.server";
import { resolvePostingSetup } from "../accounting/setup.server";
import { approvalProblem } from "./approval";
import { standing } from "./approval.server";
import { contractChange } from "./contracts.server";
import { directory } from "./directory.server";
import { duplicates, store } from "./evidence.server";
import { type Command, paidNumber, paymentName } from "./input";
import {
	audit,
	author,
	type Database,
	ensure,
	lock,
	rights,
	type Tx,
	VendorError,
} from "./rights.server";

type Bill = typeof bills.$inferSelect;
const noFacts = { claimed: false, conflict: false, prepared: false };
const payable = (bill: Bill) =>
	bill.state === "approved" || bill.state === "partial";
const get = (tx: Tx, access: SQL<boolean>, id: string) =>
	tx
		.select()
		.from(bills)
		.where(and(access, eq(bills.id, id)))
		.for("update");
async function history(
	tx: Tx,
	a: Actor,
	payableId: string,
	action: string,
	reason = "",
	metadata: Record<string, unknown> = {},
) {
	await tx.insert(events).values({ payableId, action, reason, ...author(a) });
	await audit(tx, a, action, payableId, "payable", metadata);
}
async function coding(
	tx: Tx,
	scope: SQL<boolean>,
	input: { fundId: string; accountId: string },
) {
	const [active] = await tx
		.select({ id: ledgerAccounts.id })
		.from(ledgerAccounts)
		.innerJoin(funds, eq(funds.id, input.fundId))
		.where(
			and(
				scope,
				eq(funds.active, true),
				eq(ledgerAccounts.id, input.accountId),
				eq(ledgerAccounts.kind, "expense"),
				eq(ledgerAccounts.active, true),
			),
		);
	ensure(active, "Choose an active expense account and fund.");
}
async function allowedReview(
	tx: Tx,
	a: Actor,
	bill: Bill,
	scope: SQL<boolean>,
) {
	ensure(bill.state === "review", "This bill is not waiting for a decision.");
	const [limit] = await tx
		.select({ id: authority.grantId, officeId: grants.officeId })
		.from(authority)
		.innerJoin(grants, eq(grants.id, authority.grantId))
		.where(
			and(
				scope,
				eq(grants.action, "accounting.approve"),
				isNull(grants.propertyId),
				isNull(grants.mailboxId),
				assigned(a),
				sql`${bill.claimantId ?? null}::text is distinct from ${a.userId}::text`,
				eq(authority.enabled, true),
				or(isNull(authority.maximum), sql`${authority.maximum}>=${bill.cents}`),
				or(
					eq(authority.allowPreparer, true),
					sql`not exists(select 1 from ${events} where ${events.payableId}=${bill.id} and ${events.actorId}=${a.userId} and ${events.action} in ('draft','edit','submit'))`,
				),
				sql`not exists(select 1 from ${conflicts} where ${conflicts.vendorId}=${bill.vendorId} and ${conflicts.userId}=${a.userId} and ${conflicts.resolvedAt} is null)`,
			),
		)
		// The smallest limit that covers the bill is the one relied on.
		.orderBy(sql`${authority.maximum} asc nulls last`, asc(authority.grantId))
		.limit(1)
		.for("share");
	if (!limit) {
		const own = await standing(tx, a, scope);
		const [facts] = await own.facts(bill.id);
		throw new VendorError(
			approvalProblem(
				{ cents: bill.cents, ...(facts ?? noFacts) },
				own.limits,
			) ?? "Check approval authority, amount limits and conflicts.",
		);
	}
	return {
		grant: limit.id,
		a: a.seats && limit.officeId ? { ...a, officeId: limit.officeId } : a,
	};
}
async function settle(tx: Tx, scope: SQL<boolean>, bill: Bill, cents: number) {
	const next = bill.settled + cents;
	ensure(
		payable(bill) && next <= bill.cents,
		"Amount must fit the approved balance.",
	);
	const [saved] = await tx
		.update(bills)
		.set({
			settled: next,
			state: next === bill.cents ? "paid" : "partial",
			revision: bill.revision + 1,
		})
		.where(and(scope, eq(bills.id, bill.id), eq(bills.revision, bill.revision)))
		.returning({ id: bills.id });
	ensure(saved);
}
async function approve(
	tx: Tx,
	actor: Actor,
	bill: Bill,
	input: Extract<Command, { action: "approve" }>,
	scope: SQL<boolean>,
	again = "Review the possible duplicate and record the reason to proceed.",
) {
	const { accountingDate } = input;
	const { grant, a } = await allowedReview(tx, actor, bill, scope);
	const duplicate = (await duplicates(tx, a, scope)).some(
		(match) => match.id === bill.id && match.likely,
	);
	ensure(input.confirmed && (!duplicate || input.reason), again);
	await coding(tx, scope, bill);
	let controlId: string | undefined;
	const credit = bill.kind === "credit";
	if (credit) {
		const [link] = await tx
			.select()
			.from(credits)
			.where(and(scope, eq(credits.payableId, bill.id)));
		const [parent] = await get(tx, scope, link.originalId);
		ensure(
			parent &&
				parent.vendorId === bill.vendorId &&
				parent.accountId === bill.accountId &&
				parent.fundId === bill.fundId,
		);
		controlId = parent.controlId ?? undefined;
		await settle(tx, scope, parent, bill.cents);
		await history(tx, a, parent.id, "credit", bill.invoiceNumber);
	} else {
		const setup = await resolvePostingSetup(
			tx,
			scope,
			accountingDate,
			bill.fundId,
			["payables"],
		);
		controlId = setup.accounts.get("payables")?.id;
	}
	ensure(controlId);
	const base = {
		vendorId: bill.vendorId ?? undefined,
		fundId: bill.fundId,
		cents: bill.cents,
	};
	const entry = await postApproved(tx, a, {
		sourceType: "payable",
		sourceId: bill.id,
		kind: "source",
		currency: "USD",
		accountingDate,
		serviceDate: bill.serviceDate,
		reference: bill.invoiceNumber,
		lines: [
			{ ...base, side: credit ? "credit" : "debit", accountId: bill.accountId },
			{ ...base, side: credit ? "debit" : "credit", accountId: controlId },
		],
	});
	const [saved] = await tx
		.update(bills)
		.set({
			entryId: entry.id,
			controlId,
			settled: credit ? bill.cents : 0,
			state: credit ? "applied" : "approved",
			revision: bill.revision + 1,
		})
		.where(
			and(scope, eq(bills.id, bill.id), eq(bills.revision, input.revision)),
		)
		.returning({ id: bills.id });
	ensure(saved);
	await audit(tx, a, "approval", bill.id, "payable", {
		grant,
		duplicate,
		entryId: entry.id,
	});
	await history(tx, a, bill.id, "approved", input.reason);
}
async function pay(
	tx: Tx,
	a: Actor,
	bill: Bill,
	input: Extract<Command, { action: "pay" }>,
	scope: SQL<boolean>,
) {
	ensure(
		bill.controlId && payable(bill),
		"Approval is required before payment.",
	);
	const { bankId, method, cents, accountingDate, paidOn } = input;
	const reference = paymentName(method, input.reference).slice(0, 120);
	const [bank] = await tx
		.select({ accountId: bankAccounts.accountId })
		.from(bankAccounts)
		.where(and(scope, eq(bankAccounts.id, bankId)));
	ensure(bank);
	await settle(tx, scope, bill, cents);
	const id = randomUUID();
	const base = {
		vendorId: bill.vendorId ?? undefined,
		fundId: bill.fundId,
		cents,
	};
	const entry = await postEntry(tx, a, {
		sourceType: "payable.payment",
		sourceId: id,
		kind: "source",
		currency: "USD",
		accountingDate,
		paymentDate: paidOn,
		reference,
		lines: [
			{ ...base, side: "debit", accountId: bill.controlId },
			{ ...base, side: "credit", accountId: bank.accountId },
		],
	});
	await tx.insert(payments).values({
		id,
		payableId: bill.id,
		bankId,
		method,
		cents,
		reference,
		paidOn,
		entryId: entry.id,
		...author(a),
	});
	await history(tx, a, bill.id, "payment", reference);
}
/**
 * An expense that is paid already. It takes the same steps as a bill, each with
 * its own right, limit and history, in one transaction: all of them or none.
 */
async function paidOnTheSpot(
	tx: Tx,
	actor: Actor,
	input: Extract<Command, { action: "spot" }>,
	files: typeof store,
	pending: string[],
) {
	const scope = rights(actor).spot;
	await lock(
		tx,
		scope,
		"Recording a paid expense needs the rights to enter, approve and pay bills.",
	);
	const { requestId: id, vendorId, cents, paidOn, method, reference } = input;
	const read = async () => {
		const [bill] = await get(tx, scope, id);
		ensure(bill);
		return bill;
	};
	const [known] = await get(tx, scope, id);
	if (known) {
		ensure(
			known.vendorId === vendorId &&
				known.cents === cents &&
				known.serviceDate === paidOn,
			"This form was saved already. Open it again for another payment.",
		);
		return id;
	}
	const drafting = under(actor, "payables.draft");
	const [vendor] = await tx
		.select({ name: vendors.legalName })
		.from(vendors)
		.where(and(scope, eq(vendors.id, vendorId), eq(vendors.active, true)));
	ensure(vendor, "Choose an active vendor.");
	await coding(tx, scope, input);
	await tx.insert(bills).values({
		id,
		kind: "expense",
		vendorId,
		payee: vendor.name,
		invoiceNumber: paidNumber(method, reference, paidOn),
		description: input.description,
		serviceDate: paidOn,
		cents,
		fundId: input.fundId,
		accountId: input.accountId,
		...author(drafting),
	});
	if (input.evidence)
		await files.add(
			tx,
			drafting,
			id,
			{ kind: "upload", ...input.evidence },
			pending,
		);
	await history(tx, drafting, id, "draft");
	await submit(tx, drafting, id, scope);
	const review = await read();
	await approve(
		tx,
		under(actor, "accounting.approve"),
		review,
		{
			action: "approve",
			id,
			revision: review.revision,
			accountingDate: paidOn,
			confirmed: true,
			reason: input.another ? "Another payment, not the one like it" : "",
		},
		scope,
		"A payment like this one is recorded already. Say that this is another one to record it too.",
	);
	const approved = await read();
	await pay(
		tx,
		under(actor, "payables.pay"),
		approved,
		{
			action: "pay",
			id,
			revision: approved.revision,
			accountingDate: paidOn,
			paidOn,
			cents,
			bankId: input.bankId,
			reference,
			method,
		},
		scope,
	);
	return id;
}
/** Hands a draft on to whoever approves it. */
async function submit(tx: Tx, a: Actor, id: string, scope: SQL<boolean>) {
	const [saved] = await tx
		.update(bills)
		.set({ state: "review", revision: sql`${bills.revision}+1` })
		.where(and(scope, eq(bills.id, id), eq(bills.state, "draft")))
		.returning({ id: bills.id });
	ensure(saved);
	await history(tx, a, id, "submit");
}

type Void = Extract<Command, { action: "void" | "voidPayment" }>;
// A person with an interest in the payee cannot undo its records either.
async function allowedVoid(
	tx: Tx,
	a: Actor,
	bill: Bill,
	input: Void,
	scope: SQL<boolean>,
	ledgerBill = bill.id,
) {
	const [conflict] = bill.vendorId
		? await tx
				.select({ id: conflicts.id })
				.from(conflicts)
				.where(
					and(
						scope,
						eq(conflicts.vendorId, bill.vendorId),
						eq(conflicts.userId, a.userId),
						isNull(conflicts.resolvedAt),
					),
				)
		: [];
	ensure(
		bill.claimantId !== a.userId && !conflict,
		"Someone without an interest in this payee must void it.",
	);
	// Aging at any date must agree with the control account, so a correction
	// never precedes activity already posted for the bill.
	const {
		rows: [latest],
	} = await tx.execute<{ day: string }>(sql`
 select max(j.accounting_date)::text as day from journal_entry j where ${scope} and j.id in (
 select unnest(array[p.entry_id,p.void_entry_id]) from payable p where p.id=${ledgerBill}
 or p.id in (select payable_id from payable_credit where original_id=${ledgerBill})
 union all select unnest(array[pm.entry_id,pm.void_entry_id]) from payable_payment pm where pm.payable_id=${ledgerBill})`);
	ensure(latest?.day);
	ensure(
		input.accountingDate >= latest.day,
		`Choose an accounting date on or after ${latest.day}, the latest activity on this bill.`,
	);
}
// The bill owes again what a voided payment or credit had settled. Nothing is
// owed on a bill that is itself void, so the accrual kept for that part goes too.
async function unsettle(
	tx: Tx,
	a: Actor,
	scope: SQL<boolean>,
	bill: Bill,
	cents: number,
	sourceId: string,
	accountingDate: string,
) {
	const settled = bill.settled - cents;
	ensure(settled >= 0 && bill.controlId);
	if (bill.state === "void") {
		const base = {
			vendorId: bill.vendorId ?? undefined,
			fundId: bill.fundId,
			cents,
		};
		await postEntry(tx, a, {
			sourceType: "payable.void",
			sourceId,
			kind: "adjustment",
			currency: "USD",
			accountingDate,
			reference: bill.invoiceNumber,
			memo: "Remaining accrual of a voided bill",
			lines: [
				{ ...base, side: "debit", accountId: bill.controlId },
				{ ...base, side: "credit", accountId: bill.accountId },
			],
		});
	}
	const [saved] = await tx
		.update(bills)
		.set({
			settled,
			state:
				bill.state === "void" ? "void" : settled > 0 ? "partial" : "approved",
			revision: bill.revision + 1,
		})
		.where(and(scope, eq(bills.id, bill.id), eq(bills.revision, bill.revision)))
		.returning({ id: bills.id });
	ensure(saved);
}
async function voidPayment(
	tx: Tx,
	a: Actor,
	bill: Bill,
	input: Extract<Command, { action: "voidPayment" }>,
	scope: SQL<boolean>,
) {
	const { accountingDate, paymentId, reason } = input;
	const [payment] = await tx
		.select()
		.from(payments)
		.where(
			and(scope, eq(payments.id, paymentId), eq(payments.payableId, bill.id)),
		)
		.for("update");
	ensure(payment);
	ensure(!payment.voidEntryId, "This payment is already voided.");
	await allowedVoid(tx, a, bill, input, scope);
	await releaseBankLines(tx, a, payment.entryId, "payment");
	const entry = await reverseEntry(
		tx,
		a,
		{ entryId: payment.entryId, accountingDate, reference: reason },
		"payable.payment",
	);
	const [saved] = await tx
		.update(payments)
		.set({ voidEntryId: entry.id })
		.where(
			and(scope, eq(payments.id, payment.id), isNull(payments.voidEntryId)),
		)
		.returning({ id: payments.id });
	ensure(saved);
	await unsettle(tx, a, scope, bill, payment.cents, payment.id, accountingDate);
	await history(
		tx,
		a,
		bill.id,
		"payment-voided",
		`${payment.reference} · ${reason}`,
		{ paymentId, entryId: entry.id },
	);
}
async function voidRecord(
	tx: Tx,
	a: Actor,
	bill: Bill,
	input: Extract<Command, { action: "void" }>,
	scope: SQL<boolean>,
) {
	const { accountingDate, reason } = input;
	ensure(bill.state !== "void", "This record is already voided.");
	ensure(
		bill.entryId,
		"This record was never posted. Edit, return or reject it instead.",
	);
	const credit = bill.kind === "credit";
	ensure(
		credit || payable(bill),
		"Nothing is left to void on a fully settled bill. Void its payments or credits first.",
	);
	const [link] = credit
		? await tx
				.select()
				.from(credits)
				.where(and(scope, eq(credits.payableId, bill.id)))
		: [];
	await allowedVoid(tx, a, bill, input, scope, link?.originalId);
	// A credit is reversed whole. A bill keeps the accrual its payments settled.
	const entry = await reverseEntry(
		tx,
		a,
		{ entryId: bill.entryId, accountingDate, reference: reason },
		"payable",
		credit ? bill.cents : bill.cents - bill.settled,
	);
	if (link) {
		const [parent] = await get(tx, scope, link.originalId);
		ensure(parent);
		await unsettle(tx, a, scope, parent, bill.cents, bill.id, accountingDate);
		await history(
			tx,
			a,
			parent.id,
			"credit-voided",
			`${bill.invoiceNumber} · ${reason}`,
		);
	}
	const [saved] = await tx
		.update(bills)
		.set({
			state: "void",
			voidEntryId: entry.id,
			settled: credit ? 0 : bill.settled,
			revision: bill.revision + 1,
		})
		.where(
			and(scope, eq(bills.id, bill.id), eq(bills.revision, input.revision)),
		)
		.returning({ id: bills.id });
	ensure(saved);
	await history(tx, a, bill.id, "voided", reason, { entryId: entry.id });
}

export async function changeVendor(
	database: Database,
	a: Actor,
	input: Command,
	files = store,
) {
	const access = rights(a);
	return files.transaction(database, async (tx, pending) => {
		switch (input.action) {
			case "bid":
			case "award":
			case "record":
			case "contract":
				return contractChange(tx, a, input, files, pending);
			case "profile":
			case "archive":
			case "private":
			case "authority":
			case "conflict":
			case "clear":
				return directory(tx, a, input);
			case "spot":
				return paidOnTheSpot(tx, a, input, files, pending);
		}
		const scope =
			input.action === "approve" || input.action === "review"
				? access.review
				: input.action === "pay"
					? access.pay
					: input.action === "void" || input.action === "voidPayment"
						? access.correct
						: access.draft;
		a = under(
			a,
			input.action === "approve" || input.action === "review"
				? "accounting.approve"
				: input.action === "pay"
					? "payables.pay"
					: input.action === "void" || input.action === "voidPayment"
						? "accounting.correct"
						: "payables.draft",
		);
		await lock(tx, scope);
		if (
			input.action === "draft" ||
			input.action === "reimburse" ||
			input.action === "credit"
		) {
			const base = {
				...author(a),
				invoiceNumber: input.invoiceNumber,
				cents: input.cents,
				description: input.description,
				serviceDate: input.serviceDate,
			};
			let values: typeof bills.$inferInsert;
			if (input.action === "credit") {
				const [parent] = await get(tx, scope, input.originalId);
				ensure(
					parent?.vendorId &&
						payable(parent) &&
						input.cents <= parent.cents - parent.settled,
					"Choose an approved vendor balance.",
				);
				values = {
					...base,
					kind: "credit",
					vendorId: parent.vendorId,
					payee: parent.payee,
					accountId: parent.accountId,
					fundId: parent.fundId,
				};
			} else {
				const fields = {
					...base,
					dueDate: input.dueDate,
					fundId: input.fundId,
					accountId: input.accountId,
				};
				if (input.action === "reimburse") {
					const [claimant] = await tx
						.select({ id: user.id, name: user.name })
						.from(user)
						.where(and(scope, eq(user.id, input.claimantId)));
					ensure(claimant);
					values = {
						...fields,
						kind: "reimbursement",
						claimantId: claimant.id,
						payee: claimant.name,
					};
				} else {
					const [vendor] = await tx
						.select({ id: vendors.id, name: vendors.legalName })
						.from(vendors)
						.where(
							and(
								scope,
								eq(vendors.id, input.vendorId),
								eq(vendors.active, true),
							),
						);
					ensure(vendor, "Choose an active vendor.");
					values = {
						...fields,
						kind: input.kind,
						vendorId: vendor.id,
						payee: vendor.name,
					};
				}
			}
			await coding(tx, scope, values);
			const [bill] = await tx
				.insert(bills)
				.values(values)
				.returning({ id: bills.id });
			if (input.action === "credit")
				await tx
					.insert(credits)
					.values({ payableId: bill.id, originalId: input.originalId });
			await files.add(tx, a, bill.id, input.evidence, pending);
			await history(tx, a, bill.id, "draft");
			if (input.submit) await submit(tx, a, bill.id, scope);
			return bill.id;
		}
		const [bill] = await get(tx, scope, input.id);
		ensure(bill && bill.revision === input.revision);
		if (input.action === "pay") await pay(tx, a, bill, input, scope);
		else if (input.action === "approve")
			await approve(tx, a, bill, input, scope);
		else if (input.action === "void")
			await voidRecord(tx, a, bill, input, scope);
		else if (input.action === "voidPayment")
			await voidPayment(tx, a, bill, input, scope);
		else {
			let patch: Partial<Bill>;
			if (input.action === "review") {
				({ a } = await allowedReview(tx, a, bill, scope));
				patch = { state: input.decision };
			} else if (input.action === "submit") {
				ensure(bill.state === "draft");
				patch = { state: "review" };
			} else {
				ensure(bill.state === "draft" || bill.state === "returned");
				if (bill.kind === "credit")
					ensure(
						input.fundId === bill.fundId && input.accountId === bill.accountId,
					);
				await coding(tx, scope, input);
				const {
					invoiceNumber,
					cents,
					description,
					fundId,
					accountId,
					serviceDate,
					dueDate,
				} = input;
				patch = {
					state: "draft",
					invoiceNumber,
					cents,
					description,
					fundId,
					accountId,
					serviceDate,
					dueDate,
				};
			}
			const [saved] = await tx
				.update(bills)
				.set({ ...patch, revision: bill.revision + 1 })
				.where(
					and(
						scope,
						eq(bills.id, input.id),
						eq(bills.revision, input.revision),
					),
				)
				.returning({ id: bills.id });
			ensure(saved);
			if (input.action === "edit" && input.evidence)
				await files.add(tx, a, bill.id, input.evidence, pending);
			await history(
				tx,
				a,
				bill.id,
				input.action === "review" ? input.decision : input.action,
				input.action === "review" ? input.reason : "",
			);
		}
		return bill.id;
	});
}
