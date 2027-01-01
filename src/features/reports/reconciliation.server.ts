import {
	and,
	asc,
	desc,
	eq,
	gte,
	inArray,
	isNotNull,
	isNull,
	lte,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "#/db";
import {
	bankAccounts,
	bankMatches,
	bankTransactions,
	clearanceEvents,
	documentVersions,
	journalEntries as entries,
	journalLines as lines,
	payablePayments,
	payables,
	receipts,
	statementImports,
	statementRows,
	stripePayouts,
} from "#/db/schema";
import { type Actor, can } from "../access/access-sql.server";
import { openBook } from "../accounting/statement-book.server";
import {
	isOpen,
	isUndecided,
	keptLine,
	lateDays,
} from "../accounting/statements";
import {
	fingerprint,
	logChange,
	provenance,
	type Tx,
} from "../billing/context.server";
import { requireBilling, total } from "../billing/model";
import { attachable } from "../documents/publications.server";
import { plusDays } from "../payments/model";
import { rights } from "../vendors/rights.server";
import {
	type BankLine,
	type BookLine,
	type Command,
	calculate,
	isBalanced,
	type Reconciliation,
	type StatementInput,
} from "./model";
import { closings, reconciliations as history } from "./schema";

export async function checkUnlocked(
	tx: Tx,
	allowed: SQL<boolean>,
	from: string,
	to: string,
) {
	const [closed] = await tx
		.select({ id: closings.id })
		.from(closings)
		.where(
			and(
				allowed,
				isNull(closings.reopenedAt),
				lte(closings.startsOn, to),
				gte(closings.endsOn, from),
			),
		);
	requireBilling(
		!closed,
		"Reopen the financial period before changing reconciliations.",
	);
}
// Everything known about the bank lines of one account: which ones count, the
// sources that described each, and what explains them.
async function bankActivity(tx: Tx, allowed: SQL<boolean>, bankId: string) {
	const rows = await tx
		.select()
		.from(bankTransactions)
		.where(and(allowed, eq(bankTransactions.bankId, bankId)))
		.orderBy(asc(bankTransactions.occurredOn), asc(bankTransactions.id));
	const seen = await tx
		.selectDistinct({
			id: statementRows.transactionId,
			format: statementImports.format,
		})
		.from(statementRows)
		.innerJoin(
			statementImports,
			eq(statementImports.id, statementRows.importId),
		)
		.where(and(allowed, eq(statementImports.bankId, bankId)));
	const matches = await tx
		.select({
			transactionId: bankMatches.transactionId,
			lineId: bankMatches.lineId,
			recorded: bankMatches.recorded,
		})
		.from(bankMatches)
		.innerJoin(
			bankTransactions,
			eq(bankTransactions.id, bankMatches.transactionId),
		)
		.where(
			and(
				allowed,
				eq(bankTransactions.bankId, bankId),
				isNull(bankMatches.releasedAt),
			),
		)
		.orderBy(asc(bankMatches.transactionId), asc(bankMatches.position));
	const payouts = await tx
		.select({ id: stripePayouts.bankLineId, entryId: stripePayouts.entryId })
		.from(stripePayouts)
		.where(and(allowed, isNotNull(stripePayouts.bankLineId)));
	const byId = new Map(rows.map((row) => [row.id, row]));
	const sources = new Map<string, Set<string>>();
	for (const row of rows) {
		const kept = keptLine(byId, row).id;
		const names = sources.get(kept) ?? new Set();
		const own = seen.filter((item) => item.id === row.id);
		for (const { format } of own)
			names.add(format === "feed" ? "Bank feed" : "File");
		if (!own.length) names.add("Entered by hand");
		sources.set(kept, names);
	}
	const describe = (row: (typeof rows)[number]): BankLine => ({
		id: row.id,
		day: row.occurredOn,
		description: row.description,
		amount: row.cents,
		pending: row.pending || undefined,
		payoutEntry: payouts.find((p) => p.id === row.id)?.entryId ?? undefined,
		sources: [...(sources.get(row.id) ?? [])].sort(),
		recorded:
			matches.find((m) => m.transactionId === row.id)?.recorded ?? undefined,
	});
	return { rows, byId, matches, describe };
}

async function preview(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	input: StatementInput,
) {
	const { bankId, startsOn, endsOn, importId, evidenceId } = input;
	const [bank] = await tx
		.select()
		.from(bankAccounts)
		.where(and(allowed, eq(bankAccounts.id, bankId)));
	requireBilling(bank, "Choose a bank register.");
	let sourceDigest: string | null = null;
	if (importId) {
		const [source] = await tx
			.select()
			.from(statementImports)
			.where(
				and(
					allowed,
					eq(statementImports.id, importId),
					eq(statementImports.bankId, bankId),
				),
			);
		requireBilling(
			source?.storageKey,
			"Choose a saved document for this register.",
		);
		sourceDigest = source.digest;
	}
	if (evidenceId) {
		const [file] = await tx
			.select({ id: documentVersions.id })
			.from(documentVersions)
			.where(
				and(
					allowed,
					eq(documentVersions.id, evidenceId),
					attachable(actor, "statement"),
				),
			);
		requireBilling(
			file,
			"The attached statement is no longer available to you. Add it again.",
		);
	}
	const previous = await tx
		.select()
		.from(history)
		.where(and(allowed, eq(history.bankId, bankId), isNull(history.reopenedAt)))
		.orderBy(desc(history.endsOn));
	const prior = previous[0];
	requireBilling(
		!prior || prior.endsOn < startsOn,
		"Complete statements in order. Reopen later periods first.",
	);
	const used = new Set(
		previous.flatMap((r) => r.statement.matches.flatMap((m) => m.lineIds)),
	);
	const reconciled = new Set(
		previous.flatMap((r) => r.statement.matches.map((m) => m.transactionId)),
	);
	const activity = await bankActivity(tx, allowed, bankId);
	const { describe } = activity;
	const posted = activity.rows.filter((row) => !row.pending);
	const counts = (row: (typeof posted)[number]) =>
		isOpen(row) || isUndecided(row);
	const within = (day: string) => day >= startsOn && day <= endsOn;
	// Lines between two statements belong to neither. Never skip them.
	const skipped = posted.filter(
		(row) =>
			prior &&
			counts(row) &&
			!reconciled.has(row.id) &&
			row.occurredOn > prior.endsOn &&
			row.occurredOn < startsOn,
	);
	requireBilling(
		!prior || !skipped.length,
		`Start this statement on ${prior && plusDays(prior.endsOn, 1)}. The bank shows activity between the last statement and this one.`,
	);
	const late = posted.filter(
		(row) =>
			prior &&
			counts(row) &&
			!reconciled.has(row.id) &&
			row.occurredOn <= prior.endsOn,
	).length;
	const bankLines = posted
		.filter((row) => isOpen(row) && within(row.occurredOn))
		.map(describe);
	// A possible duplicate counts for nothing until someone decides it.
	const undecided = posted
		.filter((row) => isUndecided(row) && within(row.occurredOn))
		.map((row) => {
			const other = activity.byId.get(row.candidateId ?? "");
			return { ...describe(row), other: other ? describe(other) : undefined };
		});
	const excluded = posted
		.filter((row) => row.resolution === "excluded" && within(row.occurredOn))
		.map((row) => ({ ...describe(row), reason: row.reason ?? "" }));
	const pending = activity.rows.filter(
		(row) => row.pending && counts(row) && within(row.occurredOn),
	).length;
	const matches = bankLines.flatMap((line) => {
		const lineIds = activity.matches
			.filter((m) => m.transactionId === line.id)
			.map((m) => m.lineId);
		return lineIds.length ? [{ transactionId: line.id, lineIds }] : [];
	});
	const linked = new Set(matches.flatMap((m) => m.lineIds));
	const reversed = alias(entries, "original_entry");
	const recorded = await tx
		.select({
			id: lines.id,
			entryId: lines.entryId,
			amount: lines.cents,
			side: lines.side,
			reference: entries.reference,
			type: entries.kind,
			source: entries.sourceType,
			sourceId: entries.sourceId,
			day: entries.accountingDate,
			reverses: reversed.id,
		})
		.from(lines)
		.innerJoin(entries, eq(entries.id, lines.entryId))
		.leftJoin(reversed, eq(reversed.id, entries.reversalOf))
		.where(
			and(
				allowed,
				eq(lines.accountId, bank.accountId),
				or(
					lte(entries.accountingDate, endsOn),
					linked.size ? inArray(lines.id, [...linked]) : undefined,
				),
			),
		)
		.orderBy(asc(entries.accountingDate), asc(lines.id));
	// A verified processor payout already names the entry for its bank line.
	for (const line of bankLines) {
		if (!line.payoutEntry || matches.some((m) => m.transactionId === line.id))
			continue;
		const lineIds = recorded
			.filter((r) => r.entryId === line.payoutEntry && !used.has(r.id))
			.map((r) => r.id);
		if (lineIds.length) matches.push({ transactionId: line.id, lineIds });
	}
	const opening = recorded.filter(
		(r) => r.type === "opening" && r.day <= startsOn,
	);
	requireBilling(
		opening.length || (bank.zeroOpeningOn && bank.zeroOpeningOn <= startsOn),
		"Record a verified opening balance before reconciling.",
	);
	const start =
		prior?.statement.closing ??
		total(opening.map((r) => (r.side === "debit" ? r.amount : -r.amount)));
	const clearances = await tx
		.selectDistinctOn([clearanceEvents.lineId])
		.from(clearanceEvents)
		.where(allowed)
		.orderBy(asc(clearanceEvents.lineId), desc(clearanceEvents.revision));
	const book: BookLine[] = recorded
		.filter((r) => !used.has(r.id) && !opening.includes(r))
		.map((row) => ({
			id: row.id,
			entryId: row.entryId,
			amount: row.side === "debit" ? row.amount : -row.amount,
			reference: row.reference,
			type: row.type === "source" ? row.source : row.type,
			party: "",
			day: row.day,
			reverses: row.reverses,
			later: row.day > endsOn,
			clearedOn: clearances.find((c) => c.lineId === row.id)?.clearedOn ?? null,
		}));
	const statement: Reconciliation = { ...input, matches };
	const result = calculate(statement, bankLines, book, start, start);
	requireBilling(
		result,
		"A matched register line is no longer available. Undo the match and choose again.",
	);
	result.excluded = excluded;
	const ready = isBalanced(result) && !undecided.length;
	const digest = fingerprint({ statement, result, source: sourceDigest });
	// Suggestions are ephemeral. A saved bank statement never contains vendor contact data.
	const parties = await tx
		.select({ id: payablePayments.entryId, name: payables.payee })
		.from(payablePayments)
		.innerJoin(payables, eq(payables.id, payablePayments.payableId))
		.where(and(allowed, rights(actor).bills));
	const checks = await tx
		.select({ id: receipts.depositId, payer: receipts.payer })
		.from(receipts)
		.where(allowed);
	const options = await openBook(
		tx,
		allowed,
		bank.accountId,
		plusDays(endsOn, lateDays),
	);
	const name = (line: BookLine, sourceId?: string) => {
		const vendor = parties.find((p) => p.id === line.entryId);
		if (vendor) line.party = vendor.name;
		if (line.type === "deposit")
			line.party = checks
				.filter((r) => r.id === sourceId)
				.map((r) => r.payer.name)
				.join(" ");
	};
	for (const line of result.book)
		name(line, recorded.find((r) => r.id === line.id)?.sourceId);
	for (const line of options) name(line, line.sourceId);
	return {
		statement,
		result,
		ready,
		undecided,
		pending,
		late,
		options,
		digest,
	};
}
export async function previewStatement(
	actor: Actor,
	statement: StatementInput,
	database: Pick<typeof db, "transaction"> = db,
) {
	return database.transaction(
		(tx) => preview(tx, actor, can(actor, "accounting.view"), statement),
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}
async function clear(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	snapshot: (typeof history.$inferSelect)["snapshot"],
	restore: boolean,
) {
	for (const line of snapshot.book) {
		if (!line.matched) continue;
		const bank = snapshot.bank.find((b) => b.id === line.matched);
		requireBilling(bank);
		const day = restore ? (line.clearedOn ?? null) : bank.day;
		const change =
			await tx.execute(sql`insert into clearance_event (line_id,revision,cleared_on,actor_id,office_id)
 select ${line.id},coalesce((select max(revision) from clearance_event where line_id=${line.id}),0)+1,${day},${actor.userId},${actor.officeId ?? null} where ${allowed}`);
		requireBilling(change.rowCount);
	}
}
export async function completeStatement(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	input: Extract<Command, { action: "reconcile" }>,
) {
	const [existing] = await tx
		.select()
		.from(history)
		.where(and(allowed, eq(history.id, input.id)));
	if (existing) {
		requireBilling(existing.digest === input.digest);
		return;
	}
	const { id, digest } = input;
	const { bankId, importId, evidenceId, startsOn, endsOn } = input.statement;
	await checkUnlocked(tx, allowed, startsOn, endsOn);
	const current = await preview(tx, actor, allowed, input.statement);
	requireBilling(
		current.ready && current.digest === digest,
		"Resolve differences or refresh the statement before completing.",
	);
	for (const line of current.result.book) line.party = "";
	const [stored] = await tx
		.insert(history)
		.values({
			id,
			digest,
			bankId,
			importId,
			evidenceId,
			startsOn,
			endsOn,
			statement: current.statement,
			snapshot: current.result,
			...provenance(actor),
		})
		.returning();
	await clear(tx, actor, allowed, stored.snapshot, false);
	await logChange(tx, actor, "reconciliation", id, "complete", {
		bankId,
		importId: importId ?? null,
		evidenceId: evidenceId ?? null,
	});
}
export async function reopenStatement(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	id: string,
	reason: string,
) {
	const [row] = await tx
		.select()
		.from(history)
		.where(and(allowed, eq(history.id, id), isNull(history.reopenedAt)));
	requireBilling(row);
	await checkUnlocked(tx, allowed, row.startsOn, row.endsOn);
	const [latest] = await tx
		.select({ id: history.id })
		.from(history)
		.where(
			and(allowed, eq(history.bankId, row.bankId), isNull(history.reopenedAt)),
		)
		.orderBy(desc(history.endsOn))
		.limit(1);
	requireBilling(
		latest?.id === id,
		"Reopen the most recent reconciliation first.",
	);
	await clear(tx, actor, allowed, row.snapshot, true);
	const updated = await tx
		.update(history)
		.set({ reopenedAt: new Date(), reopenedBy: actor.userId, reason })
		.where(and(allowed, eq(history.id, id), isNull(history.reopenedAt)));
	requireBilling(updated.rowCount);
	await logChange(tx, actor, "reconciliation", id, "reopen");
}
