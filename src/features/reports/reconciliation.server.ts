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
	archiveRecords,
	bankAccounts,
	bankMatches,
	bankTransactions,
	clearanceEvents,
	documentVersions,
	journalEntries as entries,
	journalLines as lines,
	statementImports,
	statementRows,
	stripePayouts,
} from "#/db/schema";
import { type Actor, can, under } from "../access/access-sql.server";
import { feesOf, grossOf } from "../accounting/fees.server";
import { describeBook } from "../accounting/statement-book.server";
import { isOpen, isUndecided, keptLine } from "../accounting/statements";
import {
	fingerprint,
	logChange,
	provenance,
	type Tx,
} from "../billing/context.server";
import { requireBilling, total } from "../billing/model";
import { attachable } from "../documents/publications.server";
import { plusDays } from "../payments/model";
import {
	type BankLine,
	type BookLine,
	type Command,
	calculate,
	type Draft,
	isBalanced,
	type Reconciliation,
	type Settlement,
	type StatementInput,
} from "./model";
import {
	closings,
	reconciliationDrafts as drafts,
	reconciliations as history,
} from "./schema";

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

async function checkEvidence(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	id: string,
) {
	const [file] = await tx
		.select({ id: documentVersions.id })
		.from(documentVersions)
		.where(
			and(allowed, eq(documentVersions.id, id), attachable(actor, "statement")),
		);
	requireBilling(
		file,
		"The attached statement is no longer available to you. Add it again.",
	);
}
const reversed = alias(entries, "original_entry");
// The register lines of an account, with what each one reverses. An opening
// balance that was undone and its reversal leave nothing behind, so neither is
// an opening nor activity the bank could show.
async function registerLines(
	tx: Tx,
	allowed: SQL<boolean>,
	where: SQL | undefined,
) {
	const rows = await tx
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
			corrects: reversed.kind,
			undone: sql<boolean>`exists(select 1 from journal_entry r where r.reversal_of=${entries.id})`,
			imported: sql<boolean>`exists(select 1 from ${archiveRecords} where ${archiveRecords.entryId}=${entries.id} and ${archiveRecords.undoneAt} is null)`,
		})
		.from(lines)
		.innerJoin(entries, eq(entries.id, lines.entryId))
		.leftJoin(reversed, eq(reversed.id, entries.reversalOf))
		.where(and(allowed, where))
		.orderBy(asc(entries.accountingDate), asc(lines.id));
	const fees = await feesOf(
		tx,
		allowed,
		rows.map((r) => r.id),
	);
	return rows
		.filter(
			(r) => !(r.type === "opening" && r.undone) && r.corrects !== "opening",
		)
		.map((r) => ({ ...r, kept: fees.get(r.id) }));
}
type Recorded = Awaited<ReturnType<typeof registerLines>>[number];
const signed = (r: Recorded) => (r.side === "debit" ? r.amount : -r.amount);
const bookLine = (r: Recorded): BookLine => ({
	id: r.id,
	entryId: r.entryId,
	amount: signed(r),
	reference: r.reference,
	type: r.type === "source" ? r.source : r.type,
	party: "",
	day: r.day,
	reverses: r.reverses,
	...(r.kept && !r.undone ? grossOf(r.amount, r.kept) : {}),
});
const latestClearances = (tx: Tx, allowed: SQL<boolean>) =>
	tx
		.selectDistinctOn([clearanceEvents.lineId])
		.from(clearanceEvents)
		.where(allowed)
		.orderBy(asc(clearanceEvents.lineId), desc(clearanceEvents.revision));
const activeStatements = (tx: Tx, allowed: SQL<boolean>, bankId: string) =>
	tx
		.select()
		.from(history)
		.where(and(allowed, eq(history.bankId, bankId), isNull(history.reopenedAt)))
		.orderBy(desc(history.endsOn));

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
	if (evidenceId) await checkEvidence(tx, actor, allowed, evidenceId);
	const previous = await activeStatements(tx, allowed, bankId);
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
	const recorded = await registerLines(
		tx,
		allowed,
		and(
			eq(lines.accountId, bank.accountId),
			or(
				lte(entries.accountingDate, endsOn),
				linked.size ? inArray(lines.id, [...linked]) : undefined,
			),
		),
	);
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
		prior ||
			opening.length ||
			(bank.zeroOpeningOn && bank.zeroOpeningOn <= startsOn),
		"Record a verified opening balance before reconciling.",
	);
	const start = prior?.statement.closing ?? total(opening.map(signed));
	const clearances = await latestClearances(tx, allowed);
	const book: BookLine[] = recorded
		.filter((r) => !used.has(r.id) && !opening.includes(r))
		.map((row) => ({
			...bookLine(row),
			later: row.day > endsOn,
			clearedOn: clearances.find((c) => c.lineId === row.id)?.clearedOn ?? null,
		}));
	// An entry that the statement shows and no bank line explains stands for its
	// own line, on a day within the statement.
	const explained = new Set(matches.flatMap((m) => m.lineIds));
	const elsewhere = activity.matches.filter((m) => !explained.has(m.lineId));
	for (const lineId of new Set(input.ticked)) {
		if (explained.has(lineId)) continue;
		const line = book.find((row) => row.id === lineId);
		requireBilling(
			line && !line.later && !elsewhere.some((m) => m.lineId === lineId),
			"An entry that you ticked is no longer open in this account. Look at the list again.",
		);
		bankLines.push({
			id: line.id,
			day: line.day < startsOn ? startsOn : line.day,
			description: line.reference,
			amount: line.amount,
			ticked: true,
		});
		matches.push({ transactionId: line.id, lineIds: [line.id] });
	}
	const statement: Reconciliation = { ...input, matches };
	const result = calculate(statement, bankLines, book, start, start);
	requireBilling(
		result,
		"A matched register line is no longer available. Undo the match and choose again.",
	);
	result.excluded = excluded;
	const ready = isBalanced(result) && !undecided.length;
	const digest = fingerprint({ statement, result, source: sourceDigest });
	// Who and what is for the person at the screen. A saved reconciliation never
	// contains it.
	const sourceOf = new Map(recorded.map((row) => [row.id, row.sourceId]));
	const described = result.book.map((line) => ({
		...line,
		accountId: bank.accountId,
		sourceId: sourceOf.get(line.id) ?? "",
	}));
	await describeBook(tx, actor, allowed, described);
	for (const line of result.book) {
		const { party = "", about } =
			described.find((row) => row.id === line.id) ?? {};
		line.party = party;
		line.about = about;
	}
	return {
		statement,
		result,
		ready,
		undecided,
		pending,
		late,
		// Entries that a bank line of another period explains.
		elsewhere: elsewhere.flatMap((m) => {
			const day = activity.byId.get(m.transactionId)?.occurredOn;
			return day ? [{ lineId: m.lineId, day }] : [];
		}),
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
	const days = snapshot.book.flatMap((line) => {
		if (!line.matched) return [];
		const bank = snapshot.bank.find((b) => b.id === line.matched);
		requireBilling(bank);
		return [
			{ id: line.id, day: restore ? (line.clearedOn ?? null) : bank.day },
		];
	});
	const change =
		await tx.execute(sql`insert into clearance_event (line_id,revision,cleared_on,actor_id,office_id)
 select d.id,coalesce((select max(revision) from clearance_event where line_id=d.id),0)+1,d.day,${actor.userId},${actor.officeId ?? null}::uuid
 from jsonb_to_recordset(${JSON.stringify(days)}::jsonb) d(id uuid,day date) where ${allowed}`);
	requireBilling(change.rowCount === days.length);
}
export async function completeStatement(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	input: Extract<Command, { action: "reconcile" }>,
) {
	actor = under(actor, "accounting.correct");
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
	for (const line of current.result.book) {
		line.party = "";
		delete line.about;
	}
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
	await tx.delete(drafts).where(and(allowed, eq(drafts.bankId, bankId)));
	await logChange(tx, actor, "reconciliation", id, "complete", {
		bankId,
		importId: importId ?? null,
		evidenceId: evidenceId ?? null,
	});
}

/**
 * Where the next reconciliation of an account starts, and the one that somebody
 * has begun. Without an earlier one it starts where the books do.
 */
export async function readStart(actor: Actor, bankId: string) {
	return db.transaction((tx) => startOf(tx, actor, bankId), {
		isolationLevel: "repeatable read",
		accessMode: "read only",
	});
}
export async function startOf(tx: Tx, actor: Actor, bankId: string) {
	const view = can(actor, "accounting.view");
	const [bank] = await tx
		.select()
		.from(bankAccounts)
		.where(and(view, eq(bankAccounts.id, bankId)));
	requireBilling(bank, "Choose a bank account.");
	const [prior] = await activeStatements(tx, view, bankId);
	const [draft] = await tx
		.select({ statement: drafts.statement, updatedAt: drafts.updatedAt })
		.from(drafts)
		.where(and(view, eq(drafts.bankId, bankId)));
	const openings = prior
		? []
		: (
				await registerLines(
					tx,
					view,
					and(eq(lines.accountId, bank.accountId), eq(entries.kind, "opening")),
				)
			).filter((row) => !row.undone);
	const waiting = (await unsettled(tx, actor)).includes(bankId);
	return {
		first: !prior,
		startsOn: prior
			? plusDays(prior.endsOn, 1)
			: (openings.at(-1)?.day ?? bank.zeroOpeningOn),
		opening: prior?.statement.closing ?? total(openings.map(signed)),
		draft: draft ?? null,
		// What the running balance of a file says at the end of a month.
		monthEnds: (
			await tx
				.select({ monthEnds: statementImports.monthEnds })
				.from(statementImports)
				.where(and(view, eq(statementImports.bankId, bankId)))
				.orderBy(asc(statementImports.createdAt))
		).flatMap((row) => row.monthEnds ?? []),
		// Imported entries from before, which settle together.
		waiting,
		evidence: await tx
			.select({
				id: documentVersions.id,
				name: documentVersions.name,
				version: documentVersions.version,
			})
			.from(documentVersions)
			.where(
				and(
					can(actor, "accounting.correct"),
					view,
					attachable(actor, "statement"),
				),
			)
			.orderBy(desc(documentVersions.createdAt)),
	};
}
/** Keeps what somebody has ticked so far. It counts for nothing. */
export async function saveDraft(actor: Actor, input: Draft) {
	return db.transaction((tx) => keepDraft(tx, actor, input));
}
export async function keepDraft(tx: Tx, actor: Actor, input: Draft) {
	actor = under(actor, "accounting.correct");
	const allowed = sql<boolean>`${can(actor, "accounting.view")} and ${can(actor, "accounting.correct")}`;
	const { bankId, statement } = input;
	const [bank] = await tx
		.select({ id: bankAccounts.id })
		.from(bankAccounts)
		.where(and(allowed, eq(bankAccounts.id, bankId)));
	requireBilling(bank);
	if (!statement) {
		await tx.delete(drafts).where(and(allowed, eq(drafts.bankId, bankId)));
		return;
	}
	if (statement.evidenceId)
		await checkEvidence(tx, actor, allowed, statement.evidenceId);
	const now = { statement, actorId: actor.userId, updatedAt: new Date() };
	await tx
		.insert(drafts)
		.values({ bankId, ...now })
		.onConflictDoUpdate({ target: drafts.bankId, set: now });
}

// Imported ledger rows that the earlier system had already seen clear. They
// have no bank lines here, so they settle together, and only at a balance the
// bank stated. Entries recorded in this application are never part of it.
async function settle(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	input: Settlement,
) {
	const { bankId, through, balance, evidenceId } = input;
	const [bank] = await tx
		.select()
		.from(bankAccounts)
		.where(and(allowed, eq(bankAccounts.id, bankId)));
	requireBilling(bank, "Choose a bank register.");
	if (evidenceId) await checkEvidence(tx, actor, allowed, evidenceId);
	const previous = await activeStatements(tx, allowed, bankId);
	const prior = previous[0];
	requireBilling(
		!prior || prior.endsOn < through,
		`This register is reconciled through ${prior?.endsOn}. Choose a later date.`,
	);
	const activity = await bankActivity(tx, allowed, bankId);
	const used = new Set([
		...previous.flatMap((r) => r.statement.matches.flatMap((m) => m.lineIds)),
		...activity.matches.map((m) => m.lineId),
	]);
	const reconciled = new Set(
		previous.flatMap((r) => r.statement.matches.map((m) => m.transactionId)),
	);
	requireBilling(
		!activity.rows.some(
			(row) =>
				!row.pending &&
				(isOpen(row) || isUndecided(row)) &&
				!reconciled.has(row.id) &&
				row.occurredOn <= through,
		),
		"Bank lines are on file for these dates. Match them under a statement, or choose a date before the first of them.",
	);
	const recorded = (
		await registerLines(
			tx,
			allowed,
			and(
				eq(lines.accountId, bank.accountId),
				lte(entries.accountingDate, through),
			),
		)
	).filter((r) => !used.has(r.id));
	const opening = recorded.filter((r) => r.type === "opening");
	const start = prior?.statement.closing ?? total(opening.map(signed));
	const clearances = await latestClearances(tx, allowed);
	const book = recorded
		.filter((r) => r.type !== "opening")
		.map((row) => ({
			...bookLine(row),
			clearedOn: clearances.find((c) => c.lineId === row.id)?.clearedOn ?? null,
			eligible: row.imported && !row.undone && !row.reverses,
		}));
	const eligible = book.filter((line) => line.eligible);
	requireBilling(
		eligible.length,
		"No imported ledger rows are waiting in this register through that date.",
	);
	const open = new Set(input.outstanding);
	requireBilling(
		input.outstanding.every((id) => eligible.some((line) => line.id === id)),
		"A row left outstanding is no longer in this list. Review it again.",
	);
	const settled = eligible.filter((line) => !open.has(line.id));
	const amount = total(settled.map((line) => line.amount));
	return {
		start,
		startsOn: prior
			? plusDays(prior.endsOn, 1)
			: [eligible[0].day, bank.zeroOpeningOn ?? through].sort()[0],
		lines: eligible.map(({ eligible: _eligible, ...line }) => line),
		book: book.map(({ eligible: _eligible, ...line }) => line),
		settled: settled.map((line) => line.id),
		amount,
		difference: total([balance, -start, -amount]),
		digest: fingerprint({
			input,
			start,
			settled: settled.map((line) => [line.id, line.amount]),
		}),
	};
}
// Registers that hold imported rows nobody has marked as cleared.
export async function unsettled(tx: Tx, actor: Actor) {
	const rows = await tx
		.select({ id: bankAccounts.id })
		.from(bankAccounts)
		.where(
			and(
				can(actor, "accounting.view"),
				sql`exists(select 1 from archive_record imported
 join journal_line line on line.entry_id=imported.entry_id
 join journal_entry entry on entry.id=line.entry_id and entry.kind<>'opening'
 where imported.undone_at is null and line.account_id=${bankAccounts.accountId}
 and not exists(select 1 from journal_entry r where r.reversal_of=entry.id)
 and (select c.cleared_on from clearance_event c where c.line_id=line.id order by c.revision desc limit 1) is null)`,
			),
		);
	return rows.map((row) => row.id);
}
export async function previewSettlement(
	actor: Actor,
	input: Settlement,
	database: Pick<typeof db, "transaction"> = db,
) {
	return database.transaction(
		async (tx) => {
			const { book: _book, ...view } = await settle(
				tx,
				actor,
				can(actor, "accounting.view"),
				input,
			);
			return view;
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}
// Kept as a completed statement without bank lines, so that the next statement
// starts after it, and reopening it puts every row back.
export async function completeSettlement(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	command: Extract<Command, { action: "settle" }>,
) {
	actor = under(actor, "accounting.correct");
	const { id, digest, basis, settlement } = command;
	const [existing] = await tx
		.select({ digest: history.digest })
		.from(history)
		.where(and(allowed, eq(history.id, id)));
	if (existing) {
		requireBilling(existing.digest === digest);
		return;
	}
	const { bankId, through, balance, evidenceId } = settlement;
	const view = await settle(tx, actor, allowed, settlement);
	await checkUnlocked(tx, allowed, view.startsOn, through);
	requireBilling(
		view.digest === digest && !view.difference && view.settled.length,
		"The register does not equal the bank balance. Nothing was settled.",
	);
	const statement: Reconciliation = {
		bankId,
		evidenceId,
		startsOn: view.startsOn,
		endsOn: through,
		opening: view.start,
		closing: balance,
		matches: [{ transactionId: id, lineIds: view.settled }],
	};
	const snapshot = calculate(
		statement,
		[
			{
				id,
				day: through,
				description: `Imported history settled, ${view.settled.length} rows`,
				amount: view.amount,
			},
		],
		view.book,
		view.start,
		view.start,
	);
	requireBilling(snapshot && isBalanced(snapshot));
	await tx.insert(history).values({
		id,
		digest,
		bankId,
		evidenceId,
		startsOn: view.startsOn,
		endsOn: through,
		statement,
		snapshot,
		basis,
		...provenance(actor),
	});
	await clear(tx, actor, allowed, snapshot, false);
	await logChange(tx, actor, "reconciliation", id, "settle", {
		bankId,
		through,
		balance,
		rows: view.settled.length,
		outstanding: settlement.outstanding.length,
		basis,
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
	actor = under(actor, "accounting.correct");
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
