import { and, eq, inArray, isNull, max, or, type SQL, sql } from "drizzle-orm";
import { association, reconciliations, stripePayouts } from "#/db/schema";
import { type Actor, can, under } from "#/features/access/access-sql.server";
import { plusDays } from "#/features/payments/model";
import { suggest } from "#/features/reports/model";
import { feeEntry, unitsOf } from "./entry-sets";
import { shareFee } from "./fees";
import { linkFees } from "./fees.server";
import type { LineChange } from "./finance";
import { logChange, logChanges, modify, unavailable } from "./finance.server";
import {
	bankAccounts,
	bankMatches,
	bankTransactions,
	feedExceptions,
} from "./finance-schema";
import type { LineInput } from "./journal";
import { postEntry, postItself, reverseEntry } from "./journal.server";
import type { System } from "./poster.server";
import {
	journalEntries as entries,
	ledgerAccounts,
	journalLines as lines,
	postingMappings,
} from "./schema";
import { AccountingError, type LedgerTransaction as Tx } from "./setup.server";
import { appendedCheck, lineSource, openBook } from "./statement-book.server";
import { classify, heldLines } from "./statement-store.server";
import {
	checkOf,
	isJoined,
	isMerged,
	isOpen,
	isUndecided,
	keptLine,
	lateDays,
	nearDays,
	pairDays,
	type RecordKind,
	saidCheck,
} from "./statements";

type Row = typeof bankTransactions.$inferSelect;
/** The application, and why it is sure. */
export type Itself = System & { reason: string };
const refuse: (message: string) => never = (message) => {
	throw new AccountingError(message);
};

async function readLine(tx: Tx, allowed: SQL<boolean>, id: string) {
	const [row] = await tx
		.select()
		.from(bankTransactions)
		.where(and(allowed, eq(bankTransactions.id, id)))
		.for("update");
	if (!row) throw new AccountingError(unavailable);
	return row;
}
async function readBank(tx: Tx, allowed: SQL<boolean>, id: string) {
	const [bank] = await tx
		.select()
		.from(bankAccounts)
		.where(and(allowed, eq(bankAccounts.id, id)));
	if (!bank) throw new AccountingError(unavailable);
	return bank;
}
const activeMatches = (tx: Tx, allowed: SQL<boolean>, ids: string[]) =>
	tx
		.select({ match: bankMatches, entryId: lines.entryId })
		.from(bankMatches)
		.innerJoin(lines, eq(lines.id, bankMatches.lineId))
		.where(
			and(
				allowed,
				inArray(bankMatches.transactionId, ids),
				isNull(bankMatches.releasedAt),
			),
		);

// Nothing recorded explains these lines: no match, payout or reconciliation.
async function requireUnmatched(
	tx: Tx,
	allowed: SQL<boolean>,
	rows: Row[],
	message = "This bank line is already matched to recorded activity. Undo the match first.",
) {
	const ids = rows.map((row) => row.id);
	const matched = await activeMatches(tx, allowed, ids);
	const [payout] = await tx
		.select({ id: stripePayouts.id })
		.from(stripePayouts)
		.where(and(allowed, inArray(stripePayouts.bankLineId, ids)));
	if (matched.length || payout) refuse(message);
	await requireUnreconciled(tx, allowed, ids);
}
async function requireUnreconciled(
	tx: Tx,
	allowed: SQL<boolean>,
	ids: string[],
) {
	const completed = await tx.execute(
		sql`select 1 from ${reconciliations} r cross join lateral jsonb_array_elements(r.statement->'matches') m
 where ${allowed} and r.reopened_at is null and m->>'transactionId' in (${sql.join(
		ids.map((id) => sql`${id}`),
		sql`,`,
 )})`,
	);
	if (completed.rowCount)
		refuse("Reopen the reconciliation before changing this bank line.");
}
// New activity cannot join a range that has already been reconciled.
async function requireOpenRange(
	tx: Tx,
	allowed: SQL<boolean>,
	bankId: string,
	day: string,
) {
	const [last] = await tx
		.select({ endsOn: max(reconciliations.endsOn) })
		.from(reconciliations)
		.where(
			and(
				allowed,
				eq(reconciliations.bankId, bankId),
				isNull(reconciliations.reopenedAt),
			),
		);
	if (last?.endsOn && day <= last.endsOn)
		refuse(
			`This account is reconciled through ${last.endsOn}. Reopen that reconciliation first.`,
		);
}
async function readyLine(tx: Tx, allowed: SQL<boolean>, id: string) {
	const row = await readLine(tx, allowed, id);
	if (row.pending) refuse("Wait until the bank posts this pending line.");
	if (isUndecided(row)) refuse("Decide the possible duplicate first.");
	if (!isOpen(row)) refuse("This bank line was set aside. Restore it first.");
	await requireUnmatched(tx, allowed, [row]);
	await requireOpenRange(tx, allowed, row.bankId, row.occurredOn);
	return { row, bank: await readBank(tx, allowed, row.bankId) };
}

async function link(
	tx: Tx,
	actor: Actor | Itself,
	allowed: SQL<boolean>,
	transactionId: string,
	lineIds: string[],
	recorded: RecordKind | null,
) {
	const by = "system" in actor ? undefined : actor;
	const rows = lineIds.map(
		(id, index) => sql`(${id}::uuid,${index + 1}::integer)`,
	);
	const result = await tx.execute(sql`
 insert into ${bankMatches} (transaction_id,line_id,position,recorded,automatic,actor_id,office_id)
 select ${transactionId},items.line,items.position,case when items.position=1 then ${recorded}::text end,${"system" in actor ? actor.reason : null},${by?.userId ?? null},${by?.officeId ?? null}::uuid
 from (values ${sql.join(rows, sql`,`)}) items(line,position) where ${allowed}
 on conflict do nothing`);
	if (result.rowCount !== lineIds.length)
		refuse("A register line or bank line is already matched. Refresh.");
}

async function decide(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	id: string,
	values: Pick<Row, "candidateId" | "resolution" | "reason">,
) {
	const [changed] = await tx
		.update(bankTransactions)
		.set({
			...values,
			decidedBy: values.resolution ? actor.userId : null,
			decidedAt: values.resolution ? new Date() : null,
		})
		.where(and(allowed, eq(bankTransactions.id, id)))
		.returning({ id: bankTransactions.id });
	if (!changed) throw new AccountingError(unavailable);
}

async function resolve(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	input: Extract<LineChange, { action: "resolve" }>,
) {
	const row = await readLine(tx, allowed, input.transactionId);
	if (!row.candidateId || row.resolution) refuse(unavailable);
	const other = await readLine(tx, allowed, row.candidateId);
	if (other.bankId !== row.bankId) refuse(unavailable);
	let { resolution, keep } = input;
	// The posted line must be the one that counts.
	if (resolution === "duplicate" && other.pending && !row.pending) {
		if (row.cents === other.cents) resolution = "advance";
		else keep = "this";
	}
	if (resolution === "advance") {
		if (!other.pending || row.pending || row.cents !== other.cents)
			refuse("Choose a pending match for the same amount.");
		await tx
			.update(bankTransactions)
			.set({
				pending: false,
				description: row.description,
				externalId: row.externalId ?? other.externalId,
				checkNumber: row.checkNumber ?? other.checkNumber,
				reference: row.reference ?? other.reference,
				occurredOn: row.occurredOn,
			})
			.where(and(allowed, eq(bankTransactions.id, other.id)));
	}
	if (resolution === "duplicate" && keep === "this") {
		if (row.pending && !other.pending)
			refuse("Keep the line the bank has posted.");
		if (isMerged(other) || other.resolution === "excluded")
			refuse("The other record was set aside. Keep this one separate.");
		await requireUnmatched(tx, allowed, [other]);
		await requireOpenRange(tx, allowed, row.bankId, row.occurredOn);
		await decide(tx, actor, allowed, row.id, {
			candidateId: null,
			resolution: null,
			reason: null,
		});
		await decide(tx, actor, allowed, other.id, {
			candidateId: row.id,
			resolution: "duplicate",
			reason: null,
		});
	} else
		await decide(tx, actor, allowed, row.id, {
			candidateId: other.id,
			resolution,
			reason: null,
		});
	await logChange(tx, actor, "transaction", row.id, resolution, {
		candidateId: other.id,
		kept: keep === "this" ? row.id : other.id,
	});
}

async function dismiss(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	input: Extract<LineChange, { action: "dismiss" }>,
) {
	const ids = [...new Set(input.transactionIds)];
	const rows = await tx
		.select()
		.from(bankTransactions)
		.where(and(allowed, inArray(bankTransactions.id, ids)))
		.for("update");
	if (rows.length !== ids.length) refuse(unavailable);
	if (rows.some((row) => !isOpen(row) && !isUndecided(row)))
		refuse("A selected bank line is already set aside.");
	await requireUnmatched(tx, allowed, rows);
	let keptId: string | undefined;
	if (input.duplicateOf) {
		const [row] = rows;
		const held = await tx
			.select()
			.from(bankTransactions)
			.where(and(allowed, eq(bankTransactions.bankId, row.bankId)));
		const byId = new Map(held.map((item) => [item.id, item]));
		const other = byId.get(input.duplicateOf);
		const kept = other && keptLine(byId, other);
		if (
			rows.length !== 1 ||
			!kept ||
			kept.id === row.id ||
			kept.cents !== row.cents
		)
			refuse("Choose another line of this account for the same amount.");
		keptId = kept.id;
	}
	for (const row of rows) {
		await decide(tx, actor, allowed, row.id, {
			candidateId: keptId ?? row.candidateId,
			resolution: keptId ? "duplicate" : "excluded",
			reason: input.reason,
		});
		await logChange(tx, actor, "transaction", row.id, "dismiss", {
			as: keptId ? "duplicate" : "excluded",
			candidateId: keptId ?? null,
			reason: input.reason,
		});
	}
}

/** Somebody looked at a line that could not be imported. */
async function reviewException(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	id: string,
) {
	const [row] = await tx
		.update(feedExceptions)
		.set({ reviewedBy: actor.userId, reviewedAt: new Date() })
		.where(
			and(
				allowed,
				eq(feedExceptions.id, id),
				isNull(feedExceptions.reviewedAt),
			),
		)
		.returning({ bankId: feedExceptions.bankId });
	if (!row) throw new AccountingError(unavailable);
	await logChange(tx, actor, "bank", row.bankId, "review-feed-line", { id });
}

async function restore(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	id: string,
) {
	const row = await readLine(tx, allowed, id);
	if (row.resolution !== "duplicate" && row.resolution !== "excluded")
		refuse(unavailable);
	await requireOpenRange(tx, allowed, row.bankId, row.occurredOn);
	// The application took a posted line for this pending one. Both are again what
	// they were, and a person decides.
	if (isJoined(row) && row.candidateId) {
		const posted = await readLine(tx, allowed, row.candidateId);
		await requireUnmatched(tx, allowed, [posted]);
		await requireOpenRange(tx, allowed, posted.bankId, posted.occurredOn);
		await decide(tx, actor, allowed, id, {
			candidateId: null,
			resolution: null,
			reason: null,
		});
		await tx
			.update(bankTransactions)
			.set({
				candidateId: id,
				decidedBy: actor.userId,
				decidedAt: new Date(),
			})
			.where(and(allowed, eq(bankTransactions.id, posted.id)));
		return logChange(tx, actor, "transaction", id, "restore", {
			from: "posted",
			candidateId: posted.id,
		});
	}
	await decide(tx, actor, allowed, id, {
		candidateId: row.candidateId,
		resolution: row.resolution === "duplicate" ? "distinct" : null,
		reason: null,
	});
	await logChange(tx, actor, "transaction", id, "restore", {
		from: row.resolution,
		reason: row.reason,
	});
}

export async function requirePosting(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
) {
	const [permission] = await tx
		.select({ post: can(actor, "accounting.post") })
		.from(association)
		.where(allowed);
	if (!permission?.post) refuse("Recording an entry requires posting access.");
}
// An undone entry stays in the journal, so a new one needs its own key.
async function nextSource(tx: Tx, allowed: SQL<boolean>, id: string) {
	const earlier = await tx
		.select({ id: entries.id })
		.from(entries)
		.where(
			and(
				allowed,
				eq(entries.sourceType, lineSource),
				or(
					eq(entries.sourceId, id),
					sql`${entries.sourceId} like ${`${id}/%`}`,
				),
			),
		);
	return earlier.length ? `${id}/${earlier.length + 1}` : id;
}

async function match(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	input: Extract<LineChange, { action: "match" }>,
	// The entries of each account, read once for many lines.
	read?: Map<string, Awaited<ReturnType<typeof openBook>>>,
) {
	const { row, bank } = await readyLine(tx, allowed, input.transactionId);
	const through = plusDays(row.occurredOn, lateDays);
	if (read && !read.has(bank.accountId))
		read.set(bank.accountId, await openBook(tx, allowed, bank.accountId));
	const book =
		read?.get(bank.accountId)?.filter((line) => line.day <= through) ??
		(await openBook(tx, allowed, bank.accountId, through));
	const ids = [...new Set(input.lineIds)];
	const chosen = book.filter((line) => ids.includes(line.id));
	const sum = chosen.reduce((n, line) => n + BigInt(line.amount), 0n);
	const fee = input.feeCents ?? 0;
	if (chosen.length !== ids.length || sum - BigInt(fee) !== BigInt(row.cents))
		refuse(
			fee
				? "The selected register lines less the processing fee must equal the bank amount."
				: "Select unmatched register lines of this account that equal the bank amount.",
		);
	// The fee can be in the books already, and a second one would count it twice.
	const known = feeEntry(
		row,
		unitsOf(book.filter((line) => !ids.includes(line.id))),
		fee,
	);
	if (known)
		refuse(
			`“${known.lines[0].reference}” on ${known.lines[0].day} is an unmatched entry of this fee. Match it together with the payments.`,
		);
	const posted = fee
		? await postFee(tx, actor, allowed, row, bank.accountId, ids, fee)
		: undefined;
	await link(
		tx,
		actor,
		allowed,
		row.id,
		[...(posted?.lineIds ?? []), ...ids],
		posted ? "fee" : null,
	);
	await logChange(tx, actor, "transaction", row.id, "match", {
		lines: ids.length,
		...(posted ? { entryId: posted.id, fee } : {}),
	});
}

// The bank received less than the deposits recorded for this line. One entry
// takes the difference out of the register, and each fund bears the fee of its
// own deposits.
async function postFee(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	row: Row,
	accountId: string,
	ids: string[],
	fee: number,
) {
	await requirePosting(tx, actor, allowed);
	if (row.cents < 0) refuse("A processing fee belongs to money in.");
	const chosen = await tx
		.select({
			id: lines.id,
			fundId: lines.fundId,
			side: lines.side,
			cents: lines.cents,
		})
		.from(lines)
		.where(and(allowed, inArray(lines.id, ids)))
		.orderBy(lines.id);
	if (chosen.some((line) => line.side === "credit"))
		refuse("Select only deposits when a processor kept a fee.");
	const shares = shareFee(
		fee,
		chosen.map((line) => line.cents),
	);
	const perFund = new Map<string, number>();
	for (const [i, line] of chosen.entries())
		perFund.set(line.fundId, (perFund.get(line.fundId) ?? 0) + shares[i]);
	const posted = await postEntry(tx, actor, {
		sourceType: lineSource,
		sourceId: await nextSource(tx, allowed, row.id),
		kind: "fee",
		currency: "USD",
		accountingDate: row.occurredOn,
		reference: `Processing fee · ${row.description}`.slice(0, 120),
		lines: [...perFund].flatMap(([fundId, cents]): LineInput[] =>
			cents
				? [
						{ fundId, cents, side: "debit", purpose: "processorFees" },
						{ fundId, cents, side: "credit", accountId },
					]
				: [],
		),
	});
	if (posted.replayed) refuse("This bank line already has an entry.");
	await linkFees(
		tx,
		allowed,
		chosen.flatMap((line, i) =>
			shares[i] ? [{ line: line.id, entry: posted.id, cents: shares[i] }] : [],
		),
	);
	const created = await tx
		.select({ id: lines.id })
		.from(lines)
		.where(
			and(
				allowed,
				eq(lines.entryId, posted.id),
				eq(lines.accountId, accountId),
			),
		)
		.orderBy(lines.position);
	return { id: posted.id, lineIds: created.map((line) => line.id) };
}

async function unmatch(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	id: string,
	// What went with other lines of the same request.
	freed = new Set<string>(),
) {
	await readLine(tx, allowed, id);
	const own = await activeMatches(tx, allowed, [id]);
	if (!own.length) {
		if (freed.has(id)) return;
		refuse(unavailable);
	}
	const posted = own.find(({ match }) => match.recorded);
	const released = own.map(({ match }) => match);
	if (posted) {
		// A recorded transfer explains a line of both accounts.
		// The fee a processor kept shares its bank line with the deposits.
		const others = await tx
			.select({ match: bankMatches })
			.from(bankMatches)
			.innerJoin(lines, eq(lines.id, bankMatches.lineId))
			.where(
				and(
					allowed,
					eq(lines.entryId, posted.entryId),
					isNull(bankMatches.releasedAt),
				),
			);
		released.push(
			...others.flatMap(({ match }) =>
				released.some((row) => row.id === match.id) ? [] : [match],
			),
		);
	}
	await requireUnreconciled(
		tx,
		allowed,
		released.map((row) => row.transactionId),
	);
	if (posted) {
		const [entry] = await tx
			.select()
			.from(entries)
			.where(and(allowed, eq(entries.id, posted.entryId)));
		const [reversal] = await tx
			.select({ id: entries.id })
			.from(entries)
			.where(and(allowed, eq(entries.reversalOf, posted.entryId)));
		if (!entry) throw new AccountingError(unavailable);
		if (!reversal)
			await reverseEntry(tx, actor, {
				entryId: entry.id,
				accountingDate: entry.accountingDate,
				reference: `Undo ${entry.reference}`.slice(0, 120),
			});
	}
	// Reversing an entry releases what it explained, so this is without the
	// condition that they are still active.
	await tx
		.update(bankMatches)
		.set({
			releasedAt: sql`coalesce(${bankMatches.releasedAt},now())`,
			undone: true,
		})
		.where(
			and(
				allowed,
				inArray(
					bankMatches.id,
					released.map((row) => row.id),
				),
			),
		);
	for (const row of released) freed.add(row.transactionId);
	await logChange(tx, actor, "transaction", id, "unmatch", {
		reversed: posted?.entryId ?? null,
	});
}

const controls = [
	"undeposited",
	"receivables",
	"clearing",
	"payables",
	"unapplied",
] as const;

async function requireNew(
	tx: Tx,
	allowed: SQL<boolean>,
	row: Row,
	accountId: string,
) {
	const book = await openBook(
		tx,
		allowed,
		accountId,
		plusDays(row.occurredOn, nearDays),
	);
	const [similar] = suggest(
		{
			id: row.id,
			day: row.occurredOn,
			description: row.description,
			check: checkOf(row),
			amount: row.cents,
		},
		book,
	);
	if (similar && !similar.otherCheck)
		refuse(
			`“${similar.lines[0].reference}” on ${similar.lines[0].day} is already recorded for this amount. Match it, or confirm that this is a different event.`,
		);
}

const chooseAccount =
	"Choose an account for this entry. Owner payments, deposits and vendor bills are recorded in Billing and Vendors.";
/** An account that an entry from a bank line can use, or nothing. */
export async function plainAccount(
	tx: Pick<Tx, "select">,
	allowed: SQL<boolean>,
	id: string,
) {
	const [account] = await tx
		.select({ kind: ledgerAccounts.kind })
		.from(ledgerAccounts)
		.where(
			and(
				allowed,
				eq(ledgerAccounts.id, id),
				eq(ledgerAccounts.active, true),
				sql`not exists(select 1 from ${bankAccounts} where ${bankAccounts.accountId}=${ledgerAccounts.id})`,
				sql`not exists(select 1 from ${postingMappings} where ${postingMappings.accountId}=${ledgerAccounts.id} and ${inArray(postingMappings.purpose, [...controls])})`,
			),
		);
	return account;
}

// Post one balanced entry for a bank line and link both in one transaction. The
// application does the same by itself where the bank or a rule says what it is.
export async function record(
	tx: Tx,
	actor: Actor | Itself,
	allowed: SQL<boolean>,
	input: Extract<LineChange, { action: "record" }>,
) {
	if (!("system" in actor)) await requirePosting(tx, actor, allowed);
	const { row, bank } = await readyLine(tx, allowed, input.transactionId);
	if (!input.separate) await requireNew(tx, allowed, row, bank.accountId);
	const { entry, fundId } = input;
	const kind: RecordKind = entry.kind === "split" ? "other" : entry.kind;
	const cents = Math.abs(row.cents);
	const outgoing = row.cents < 0;
	const posting: LineInput[] = [];
	let accountingDate = row.occurredOn;
	let pair: Row | undefined;
	let other: typeof bank | undefined;
	if (entry.kind === "transfer") {
		if (entry.bankId === bank.id) refuse("Choose a different bank account.");
		other = await readBank(tx, allowed, entry.bankId);
		if (entry.transactionId) {
			pair = (await readyLine(tx, allowed, entry.transactionId)).row;
			if (
				pair.bankId !== other.id ||
				pair.cents !== -row.cents ||
				pair.occurredOn > plusDays(row.occurredOn, pairDays) ||
				pair.occurredOn < plusDays(row.occurredOn, -pairDays)
			)
				refuse(
					"Choose the other account’s line for the same amount, close to this date.",
				);
			if (!input.separate) await requireNew(tx, allowed, pair, other.accountId);
			// Date the entry when the money first moved, so that it exists in
			// the register when either statement shows it.
			if (pair.occurredOn < accountingDate) accountingDate = pair.occurredOn;
		}
		const here = { accountId: bank.accountId, fundId };
		const there = { accountId: other.accountId, fundId: entry.fundId };
		const [from, to] = outgoing ? [here, there] : [there, here];
		posting.push(
			{ ...to, side: "debit", cents },
			{ ...from, side: "credit", cents },
		);
		if (from.fundId !== to.fundId)
			posting.push(
				{ fundId: from.fundId, purpose: "balance", side: "debit", cents },
				{ fundId: to.fundId, purpose: "balance", side: "credit", cents },
			);
	} else if (entry.kind === "split") {
		const { parts } = entry;
		if (parts.reduce((n, part) => n + BigInt(part.cents), 0n) !== BigInt(cents))
			refuse("The parts have to add up to the amount of the bank line.");
		for (const accountId of new Set(parts.map((part) => part.accountId)))
			if (!(await plainAccount(tx, allowed, accountId))) refuse(chooseAccount);
		// Each fund pays its own parts out of the bank account.
		const perFund = new Map<string, number>();
		for (const part of parts)
			perFund.set(part.fundId, (perFund.get(part.fundId) ?? 0) + part.cents);
		for (const [id, amount] of perFund)
			posting.push({
				fundId: id,
				accountId: bank.accountId,
				side: outgoing ? "credit" : "debit",
				cents: amount,
			});
		for (const part of parts)
			posting.push({
				...part,
				memo: part.memo || undefined,
				side: outgoing ? "debit" : "credit",
			});
	} else {
		if (entry.kind === "fee" && !outgoing)
			refuse("A bank fee takes money out of the account.");
		if (entry.kind === "interest" && outgoing)
			refuse("Interest adds money to the account.");
		const account = await plainAccount(tx, allowed, entry.accountId);
		const wanted = { fee: "expense", interest: "income", other: account?.kind };
		if (!account || account.kind !== wanted[entry.kind]) refuse(chooseAccount);
		posting.push(
			{
				fundId,
				accountId: bank.accountId,
				side: outgoing ? "credit" : "debit",
				cents,
			},
			{
				fundId,
				accountId: entry.accountId,
				side: outgoing ? "debit" : "credit",
				cents,
			},
		);
	}
	const wanted = {
		sourceType: lineSource,
		sourceId: await nextSource(tx, allowed, row.id),
		kind: kind === "other" ? ("manual" as const) : kind,
		currency: "USD" as const,
		accountingDate,
		reference: row.description.slice(0, 120),
		memo: input.memo || undefined,
		lines: posting,
	};
	const posted =
		"system" in actor
			? await postItself(tx, wanted)
			: await postEntry(tx, actor, wanted);
	if (posted.replayed) refuse("This bank line already has an entry.");
	const created = await tx
		.select({ id: lines.id, accountId: lines.accountId })
		.from(lines)
		.where(and(allowed, eq(lines.entryId, posted.id)));
	for (const [transaction, accountId] of [
		[row, bank.accountId],
		[pair, other?.accountId],
	] as const) {
		if (!transaction) continue;
		const own = created.filter((item) => item.accountId === accountId);
		if (!own.length) throw new AccountingError(unavailable);
		await link(
			tx,
			actor,
			allowed,
			transaction.id,
			own.map((item) => item.id),
			kind,
		);
	}
	await logChange(tx, actor, "transaction", row.id, "record", {
		kind: entry.kind,
		entryId: posted.id,
		pair: pair?.id ?? null,
		...("system" in actor ? { reason: actor.reason } : {}),
	});
}

async function enter(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	input: Extract<LineChange, { action: "line" }>,
) {
	const bank = await readBank(tx, allowed, input.bankId);
	await requireOpenRange(tx, allowed, bank.id, input.occurredOn);
	const { rows, history } = await heldLines(tx, allowed, bank.id);
	const line = {
		occurredOn: input.occurredOn,
		cents: input.cents,
		description: input.description,
		externalId: null,
		pending: false,
		rowNumber: 1,
	};
	const { created } = classify(rows, history, bank.id, "manual", [line]);
	if (!created.length)
		refuse(
			"The account already holds this line. If the bank lists it twice, add a detail to the description.",
		);
	const { id, candidateId } = created[0];
	await tx.insert(bankTransactions).values({
		id,
		bankId: bank.id,
		occurredOn: line.occurredOn,
		cents: line.cents,
		description: line.description,
		pending: false,
		candidateId,
	});
	await logChange(tx, actor, "transaction", id, "enter", { bankId: bank.id });
}

// A check number that only the wording of a line says moves to its own field,
// and back. Nothing else about the line changes.
async function keepNumbers(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	input: Extract<LineChange, { action: "numbers" }>,
) {
	const ids = [...new Set(input.transactionIds)];
	const rows = await tx
		.select({
			id: bankTransactions.id,
			description: bankTransactions.description,
			checkNumber: bankTransactions.checkNumber,
			appended: appendedCheck,
			stated: sql<boolean>`exists(select 1 from statement_row r where r.transaction_id=bank_transaction.id and r.check_number is not null)`,
		})
		.from(bankTransactions)
		.where(and(allowed, inArray(bankTransactions.id, ids)))
		.for("update");
	const changed = rows.flatMap((row) => {
		const number = saidCheck(row);
		const now = input.undo ? number : null;
		return number && !row.stated && row.checkNumber === now
			? [{ id: row.id, number }]
			: [];
	});
	if (changed.length !== ids.length) refuse(unavailable);
	const { rowCount } = await tx.execute(sql`
 update ${bankTransactions} t set check_number=${input.undo ? sql`null` : sql`r.number`}
 from jsonb_to_recordset(${JSON.stringify(changed)}::jsonb) as r(id uuid,number text) where t.id=r.id and ${allowed}`);
	if (rowCount !== changed.length) refuse(unavailable);
	await logChanges(
		tx,
		actor,
		"transaction",
		input.undo ? "unnumber" : "number",
		changed.map(({ id, number }) => ({ id, metadata: { number } })),
	);
}

// The association row serializes every change here with postings,
// reconciliations and period close.
export async function changeLine(tx: Tx, actor: Actor, input: LineChange) {
	actor = under(actor, "accounting.correct");
	const allowed = modify(actor);
	const [settings] = await tx
		.select({ id: association.singleton })
		.from(association)
		.where(allowed)
		.for("update");
	if (!settings) throw new AccountingError(unavailable);
	switch (input.action) {
		case "line":
			return enter(tx, actor, allowed, input);
		case "resolve":
			return resolve(tx, actor, allowed, input);
		case "dismiss":
			return dismiss(tx, actor, allowed, input);
		case "review":
			return reviewException(tx, actor, allowed, input.exceptionId);
		case "restore":
			return restore(tx, actor, allowed, input.transactionId);
		case "match":
			return match(tx, actor, allowed, input);
		case "accept": {
			// An entry that two of them want is refused when it is linked again.
			const read = new Map();
			for (const item of input.items)
				await match(tx, actor, allowed, { action: "match", ...item }, read);
			return;
		}
		case "numbers":
			return keepNumbers(tx, actor, allowed, input);
		case "unmatch":
			return unmatch(tx, actor, allowed, input.transactionId);
		case "undo": {
			const freed = new Set<string>();
			for (const id of new Set(input.transactionIds))
				await unmatch(tx, actor, allowed, id, freed);
			return;
		}
		case "record":
			return record(tx, actor, allowed, input);
	}
}
