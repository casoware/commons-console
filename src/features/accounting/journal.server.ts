import { createHash } from "node:crypto";
import {
	and,
	asc,
	desc,
	eq,
	getTableColumns,
	inArray,
	type SQL,
	sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { z } from "zod";
import { db } from "#/db";
import { association, documentAccess, documentVersions } from "#/db/schema";
import { type Actor, can } from "#/features/access/access-sql.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import {
	balanceError,
	type EntryInput,
	entrySchema,
	formatAmount,
	nextOccurrence,
	repeatSchema,
	reverseSchema,
} from "./journal";
import { type Poster, permittedFor } from "./poster.server";
import {
	journalEntries as entries,
	ledgerAccounts,
	journalLines as lines,
} from "./schema";
import type { Purpose } from "./setup";
import {
	AccountingError,
	type LedgerTransaction,
	requireOpenPeriod,
	resolvePostingSetup,
} from "./setup.server";

type Tx = LedgerTransaction;
type Entry = z.infer<typeof entrySchema>;
type Snapshot = Omit<typeof lines.$inferInsert, "entryId" | "position" | "id">;
const unavailable = "Posting unavailable. Check your access and try again.";

async function resolveLines(tx: Tx, permitted: SQL<boolean>, input: Entry) {
	const manualIds = input.lines.flatMap((line) =>
		line.accountId ? [line.accountId] : [],
	);
	const accounts = await tx
		.select()
		.from(ledgerAccounts)
		.where(
			and(
				permitted,
				eq(ledgerAccounts.active, true),
				inArray(ledgerAccounts.id, manualIds),
			),
		);
	const explicit = new Map(accounts.map((a) => [a.id, a]));
	const setups = new Map<
		string,
		Awaited<ReturnType<typeof resolvePostingSetup>>
	>();
	for (const fundId of new Set(input.lines.map((line) => line.fundId))) {
		const required = new Set<Purpose>();
		for (const line of input.lines)
			if (line.fundId === fundId && line.purpose) required.add(line.purpose);
		setups.set(
			fundId,
			await resolvePostingSetup(tx, permitted, input.accountingDate, fundId, [
				...required,
			]),
		);
	}
	return input.lines.map((line): Snapshot => {
		const setup = setups.get(line.fundId);
		const account = line.purpose
			? setup?.accounts.get(line.purpose)
			: explicit.get(line.accountId ?? "");
		if (!setup || !account)
			throw new AccountingError("Choose active accounts for all lines.");
		return {
			...line,
			accountId: account.id,
			accountCode: account.code,
			accountName: account.name,
			fundCode: setup.fund.code,
			fundName: setup.fund.name,
		};
	});
}

async function replay(
	tx: Tx,
	permitted: SQL<boolean>,
	input: Entry,
	fingerprint: string,
) {
	const [prior] = await tx
		.select({ id: entries.id, fingerprint: entries.fingerprint })
		.from(entries)
		.where(
			and(
				permitted,
				eq(entries.sourceType, input.sourceType),
				eq(entries.sourceId, input.sourceId),
			),
		);
	if (!prior) return null;
	if (prior.fingerprint !== fingerprint)
		throw new AccountingError("This source already has a different posting.");
	return { id: prior.id, replayed: true };
}

async function writeEntry(
	tx: Tx,
	actor: Poster,
	input: Entry,
	options: {
		reversalOf?: string;
		recurringFrom?: string;
		original?: Snapshot[];
	} = {},
) {
	const permitted = permittedFor(
		actor,
		input.kind === "adjustment" || input.kind === "reversal"
			? "accounting.correct"
			: "accounting.post",
	);
	const invalid = balanceError(input.lines);
	if (invalid) throw new AccountingError(invalid);
	const fingerprint = createHash("sha256")
		.update(JSON.stringify(input))
		.digest("hex");
	const prior = await replay(tx, permitted, input, fingerprint);
	if (prior) return prior;
	const period = await requireOpenPeriod(tx, permitted, input.accountingDate);
	const snapshots =
		options.original ?? (await resolveLines(tx, permitted, input));
	const evidence = input.evidenceVersionId;
	const evidenceAllowed = evidence
		? sql`exists(select 1 from ${documentVersions} join ${documentAccess}
 on ${documentVersions.documentId}=${documentAccess.documentId}
 where ${documentAccess.userId}=${actor.userId} and ${documentVersions.id}=${evidence})`
		: sql`true`;

	const {
		rows: [entry],
	} = await tx.execute<{ id: string }>(sql`
 insert into ${entries}
 (source_type,source_id,fingerprint,line_count,kind,currency,period_id,accounting_date,service_date,payment_date,import_date,
 reference,memo,evidence_version_id,reversal_of,recurring_from,frequency,actor_id,office_id)
 select ${input.sourceType},${input.sourceId},${fingerprint},${snapshots.length},${input.kind},${input.currency},${period.id},
 ${input.accountingDate},${input.serviceDate ?? null},${input.paymentDate ?? null},${input.importDate ?? null},${input.reference},
 ${input.memo ?? null},${evidence ?? null},${options.reversalOf ?? null},${options.recurringFrom ?? null},${input.frequency ?? null},${actor.userId},${actor.officeId ?? null}
 where ${permitted} and ${evidenceAllowed}
 on conflict do nothing returning id`);
	if (!entry) {
		const existing = await replay(tx, permitted, input, fingerprint);
		if (existing) return existing;
		throw new AccountingError("Check access to the entry and its evidence.");
	}

	const rows = snapshots.map(
		(
			line,
			index,
		) => sql`(${index + 1}::integer,${line.fundId}::uuid,${line.fundCode},${line.fundName},
 ${line.accountId}::uuid,${line.accountCode},${line.accountName},${line.purpose ?? null},${line.side},${line.cents}::bigint,
 ${line.propertyId ?? null}::uuid,${line.payerId ?? null}::uuid,${line.vendorId ?? null}::uuid,${line.memo ?? null})`,
	);
	const result = await tx.execute(sql`insert into ${lines}
 (entry_id,position,fund_id,fund_code,fund_name,account_id,account_code,account_name,purpose,side,cents,property_id,payer_id,vendor_id,memo)
 select ${entry.id},items.* from (values ${sql.join(rows, sql`,`)}) items where ${permitted}`);
	if (result.rowCount !== snapshots.length)
		throw new AccountingError(unavailable);
	await appendAuditEvent(tx, {
		actor: createAuditActor("user", actor.userId),
		action: "accounting.journal.post",
		subject: createAuditSubject("entry", entry.id),
		outcome: "success",
		metadata: {
			officeId: actor.officeId ?? null,
			kind: input.kind,
			periodId: period.id,
			lineCount: snapshots.length,
			reversalOf: options.reversalOf ?? null,
		},
	});
	return { id: entry.id, replayed: false };
}

// Source modules authorize their own records and call this in the same transaction.
// The journal rechecks the actor's posting permission, including on a retry.
export async function postEntry(tx: Tx, actor: Poster, input: EntryInput) {
	const parsed = entrySchema.parse(input);
	if (
		parsed.kind === "reversal" ||
		["reversal", "occurrence"].includes(parsed.sourceType)
	)
		throw new AccountingError("Use the linked entry action.");
	return writeEntry(tx, actor, parsed);
}

async function original(tx: Tx, actor: Poster, id: string, permission: string) {
	const permitted = sql<boolean>`${permittedFor(actor, "accounting.view")} and ${permittedFor(actor, permission)}`;
	const [entry] = await tx
		.select()
		.from(entries)
		.where(and(permitted, eq(entries.id, id)))
		.for("update");
	if (!entry) throw new AccountingError(unavailable);
	const items = await tx
		.select()
		.from(lines)
		.where(and(permitted, eq(lines.entryId, id)))
		.orderBy(asc(lines.position));
	if (items.length !== entry.lineCount) throw new AccountingError(unavailable);
	return { entry, items, permitted };
}

// Source transactions are reversed only by the originating module in its own transaction.
// Pass `cents` to reverse part of an entry whose lines all carry one amount.
export async function reverseEntry(
	tx: Tx,
	actor: Poster,
	request: z.infer<typeof reverseSchema>,
	sourceType?: string,
	cents?: number,
) {
	const { entryId, accountingDate, reference } = reverseSchema.parse(request);
	const { entry, items } = await original(
		tx,
		actor,
		entryId,
		"accounting.correct",
	);
	if (
		entry.reversalOf ||
		((entry.kind === "source" ||
			(entry.kind === "adjustment" && entry.sourceType !== "manual")) &&
			entry.sourceType !== sourceType)
	)
		throw new AccountingError(
			"Use the originating record to correct this posting.",
		);
	const whole = items[0].cents;
	if (
		cents !== undefined &&
		(cents <= 0 || items.some((l) => l.cents !== whole || l.cents < cents))
	)
		throw new AccountingError("The reversal must fit the original posting.");
	const part =
		cents !== undefined && cents < whole
			? ` · Reverses ${formatAmount(cents)} of ${formatAmount(whole)}`
			: "";
	const originalLines = items.map(
		(line): Snapshot => ({
			accountId: line.accountId,
			accountCode: line.accountCode,
			accountName: line.accountName,
			fundId: line.fundId,
			fundCode: line.fundCode,
			fundName: line.fundName,
			purpose: line.purpose,
			propertyId: line.propertyId,
			payerId: line.payerId,
			vendorId: line.vendorId,
			cents: cents ?? line.cents,
			side: line.side === "debit" ? "credit" : "debit",
			memo: line.memo,
		}),
	);
	const input = entrySchema.parse({
		sourceType: "reversal",
		sourceId: entry.id,
		accountingDate,
		reference,
		memo: `Original entry dated ${entry.accountingDate}${part}`,
		currency: entry.currency,
		kind: "reversal",
		lines: originalLines.map(({ fundId, accountId, side, cents }) => ({
			fundId,
			accountId,
			side,
			cents,
		})),
	});
	return writeEntry(tx, actor, input, {
		reversalOf: entry.id,
		original: originalLines,
	});
}

export async function repeatEntry(
	tx: Tx,
	actor: Actor,
	request: z.infer<typeof repeatSchema>,
) {
	const { entryId, accountingDate } = repeatSchema.parse(request);
	const { entry, items, permitted } = await original(
		tx,
		actor,
		entryId,
		"accounting.post",
	);
	if (!entry.frequency || entry.recurringFrom || entry.sourceType !== "manual")
		throw new AccountingError("Choose the original recurring entry.");
	const [reversal] = await tx
		.select({ id: entries.id })
		.from(entries)
		.where(and(permitted, eq(entries.reversalOf, entry.id)));
	if (reversal)
		throw new AccountingError("The recurring entry has been reversed.");
	const [latest] = await tx
		.select({ date: entries.accountingDate })
		.from(entries)
		.where(and(permitted, eq(entries.recurringFrom, entry.id)))
		.orderBy(desc(entries.accountingDate))
		.limit(1);
	const due = nextOccurrence(
		entry.accountingDate,
		latest?.date ?? entry.accountingDate,
		entry.frequency,
	);
	const input = entrySchema.parse({
		sourceType: "occurrence",
		sourceId: `${entryId}/${accountingDate}`,
		kind: "recurring",
		frequency: entry.frequency,
		accountingDate,
		reference: entry.reference,
		memo: entry.memo ?? undefined,
		currency: entry.currency,
		lines: items.map(({ fundId, accountId, side, cents, memo }) => ({
			fundId,
			accountId,
			side,
			cents,
			memo: memo ?? undefined,
		})),
	});
	if (accountingDate !== due) {
		const previous = await replay(
			tx,
			permitted,
			input,
			createHash("sha256").update(JSON.stringify(input)).digest("hex"),
		);
		if (previous) return previous;
		throw new AccountingError("Review the next scheduled date and try again.");
	}
	return writeEntry(tx, actor, input, { recurringFrom: entry.id });
}

export async function readJournal(actor: Actor) {
	const view = can(actor, "accounting.view");
	const reversal = alias(entries, "reversed_by");
	const repeat = alias(entries, "occurrence");
	return db.transaction(
		async (tx) => {
			const [permissions] = await tx
				.select({
					post: can(actor, "accounting.post"),
					correct: can(actor, "accounting.correct"),
				})
				.from(association)
				.where(view);
			if (!permissions) throw new AccountingError(unavailable);
			const {
				fingerprint: _digest,
				evidenceVersionId: _evidence,
				...columns
			} = getTableColumns(entries);
			const records = await tx
				.select({
					...columns,
					reversedBy: reversal.id,
					evidenceVersionId: documentVersions.id,
					evidenceName: documentVersions.name,
					latest: sql<
						string | null
					>`(select max(${repeat.accountingDate}) from ${entries} occurrence where ${repeat.recurringFrom}=${entries.id})`,
				})
				.from(entries)
				.leftJoin(reversal, eq(reversal.reversalOf, entries.id))
				.leftJoin(
					documentVersions,
					and(
						eq(entries.evidenceVersionId, documentVersions.id),
						sql`exists(select from ${documentAccess} where ${documentAccess.documentId}=${documentVersions.documentId} and ${documentAccess.userId}=${actor.userId})`,
					),
				)
				.where(view)
				.orderBy(
					desc(entries.accountingDate),
					desc(entries.postedAt),
					desc(entries.id),
				);
			const items = await tx
				.select()
				.from(lines)
				.where(view)
				.orderBy(asc(lines.position));
			const grouped = new Map<string, typeof items>();
			for (const line of items) {
				const group = grouped.get(line.entryId) ?? [];
				group.push(line);
				grouped.set(line.entryId, group);
			}
			const evidence = await tx
				.select({
					id: documentVersions.id,
					name: documentVersions.name,
					version: documentVersions.version,
				})
				.from(documentVersions)
				.innerJoin(
					documentAccess,
					eq(documentVersions.documentId, documentAccess.documentId),
				)
				.where(and(view, eq(documentAccess.userId, actor.userId)))
				.orderBy(desc(documentVersions.createdAt));
			return {
				permissions,
				evidence,
				entries: records.map((entry) => ({
					...entry,
					lines: grouped.get(entry.id) ?? [],
				})),
			};
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}
