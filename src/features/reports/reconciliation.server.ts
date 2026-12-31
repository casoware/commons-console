import {
	and,
	asc,
	desc,
	eq,
	gte,
	isNull,
	lte,
	type SQL,
	sql,
} from "drizzle-orm";
import { db } from "#/db";
import {
	bankAccounts,
	bankTransactions,
	clearanceEvents,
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
import {
	fingerprint,
	logChange,
	provenance,
	type Tx,
} from "../billing/context.server";
import { requireBilling, total } from "../billing/model";
import { rights } from "../vendors/rights.server";
import {
	type BookLine,
	type Command,
	calculate,
	isBalanced,
	type Reconciliation,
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
async function preview(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	statement: Reconciliation,
) {
	const { bankId, startsOn, endsOn, importId } = statement;
	const [bank] = await tx
		.select()
		.from(bankAccounts)
		.where(and(allowed, eq(bankAccounts.id, bankId)));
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
		bank && source?.storageKey,
		"Choose a saved statement for this register.",
	);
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
	const transactions = await tx
		.select({
			id: bankTransactions.id,
			day: bankTransactions.occurredOn,
			description: bankTransactions.description,
			amount: bankTransactions.cents,
			payout: stripePayouts.entryId,
			candidate: bankTransactions.candidateId,
			resolution: bankTransactions.resolution,
		})
		.from(bankTransactions)
		.leftJoin(stripePayouts, eq(stripePayouts.bankLineId, bankTransactions.id))
		.where(
			and(
				allowed,
				eq(bankTransactions.bankId, bankId),
				eq(bankTransactions.pending, false),
				gte(bankTransactions.occurredOn, startsOn),
				lte(bankTransactions.occurredOn, endsOn),
				sql`(${bankTransactions.resolution} is null or ${bankTransactions.resolution}='distinct')`,
			),
		)
		.orderBy(asc(bankTransactions.occurredOn), asc(bankTransactions.id));
	const observations = await tx
		.select()
		.from(statementRows)
		.where(and(allowed, eq(statementRows.importId, source.id)));
	const bankLines = transactions.map((row) => ({
		id: row.id,
		day: row.day,
		description: row.description,
		amount: row.amount,
		payoutEntry: row.payout ?? undefined,
	}));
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
		})
		.from(lines)
		.innerJoin(entries, eq(entries.id, lines.entryId))
		.where(
			and(
				allowed,
				eq(lines.accountId, bank.accountId),
				lte(entries.accountingDate, endsOn),
			),
		)
		.orderBy(asc(entries.accountingDate), asc(lines.id));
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
			clearedOn: clearances.find((c) => c.lineId === row.id)?.clearedOn ?? null,
		}));
	const result = calculate(statement, bankLines, book, start, start);
	requireBilling(
		result,
		"Select journal lines that equal each bank amount without reusing lines.",
	);
	const unresolved = transactions.filter(
		(r) => r.candidate && !r.resolution,
	).length;
	const missing = transactions.filter(
		(r) => !observations.some((o) => o.transactionId === r.id),
	).length;
	const outside = observations.filter(
		(r) => !r.pending && (r.occurredOn < startsOn || r.occurredOn > endsOn),
	).length;
	const ready = isBalanced(result) && !unresolved && !missing && !outside;
	const digest = fingerprint({ statement, result, source: source.digest });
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
	for (const line of result.book) {
		const vendor = parties.find((p) => p.id === line.entryId);
		if (vendor) line.party = vendor.name;
		const sourceId = recorded.find((r) => r.id === line.id)?.sourceId;
		if (line.type === "deposit")
			line.party = checks
				.filter((r) => r.id === sourceId)
				.map((r) => r.payer.name)
				.join(" ");
	}
	return { result, ready, unresolved, missing, outside, digest };
}
export async function previewStatement(
	actor: Actor,
	statement: Reconciliation,
) {
	return db.transaction(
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
	const { statement, id, digest } = input;
	const { bankId, importId, startsOn, endsOn } = statement;
	await checkUnlocked(tx, allowed, startsOn, endsOn);
	const current = await preview(tx, actor, allowed, statement);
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
			startsOn,
			endsOn,
			statement,
			snapshot: current.result,
			...provenance(actor),
		})
		.returning();
	await clear(tx, actor, allowed, stored.snapshot, false);
	await logChange(tx, actor, "reconciliation", id, "complete", {
		bankId,
		importId,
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
