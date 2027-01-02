import { createHash } from "node:crypto";
import {
	and,
	asc,
	desc,
	eq,
	getTableColumns,
	inArray,
	min,
	type SQL,
	sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { z } from "zod";
import { db } from "#/db";
import { association, documentVersions } from "#/db/schema";
import { type Actor, can, under } from "#/features/access/access-sql.server";
import { needsRight } from "#/features/access/rights";
import {
	attachable,
	visibleVersion,
} from "#/features/documents/publications.server";
import {
	appendAuditEvents,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import {
	balanceError,
	type EntryInput,
	entrySchema,
	formatAmount,
	type manualSchema,
	nextOccurrence,
	repeatSchema,
	reverseSchema,
} from "./journal";
import {
	type Poster,
	permittedFor,
	type System,
	system,
} from "./poster.server";
import {
	journalEntries as entries,
	fiscalPeriods,
	ledgerAccounts,
	journalLines as lines,
} from "./schema";
import type { Purpose } from "./setup";
import {
	AccountingError,
	type LedgerTransaction,
	requireOpenPeriods,
	resolvePostingSetups,
} from "./setup.server";
import { findTransfers } from "./transfers.server";

type Tx = LedgerTransaction;
type Entry = z.infer<typeof entrySchema>;
type Snapshot = Omit<typeof lines.$inferInsert, "entryId" | "position" | "id">;
const unavailable = "Posting unavailable. Check your access and try again.";

type PostingRight = "accounting.post" | "accounting.approve";
type Item = {
	input: Entry;
	reversalOf?: string;
	recurringFrom?: string;
	original?: Snapshot[];
};

async function resolveLines(tx: Tx, permitted: SQL<boolean>, inputs: Entry[]) {
	const wanted = inputs.flatMap((input) => input.lines);
	if (!wanted.length) return () => [];
	const manualIds = new Set(
		wanted.flatMap((line) => (line.accountId ? [line.accountId] : [])),
	);
	const accounts = manualIds.size
		? await tx
				.select()
				.from(ledgerAccounts)
				.where(
					and(
						permitted,
						eq(ledgerAccounts.active, true),
						inArray(ledgerAccounts.id, [...manualIds]),
					),
				)
		: [];
	const explicit = new Map(accounts.map((a) => [a.id, a]));
	const required = new Map<string, Set<Purpose>>();
	for (const line of wanted) {
		const purposes = required.get(line.fundId) ?? new Set();
		if (line.purpose) purposes.add(line.purpose);
		required.set(line.fundId, purposes);
	}
	const setups = await resolvePostingSetups(tx, permitted, required);
	return (input: Entry) =>
		input.lines.map((line): Snapshot => {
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

const digestOf = (input: Entry) =>
	createHash("sha256").update(JSON.stringify(input)).digest("hex");
const sourceOf = (input: Pick<Entry, "sourceType" | "sourceId">) =>
	JSON.stringify([input.sourceType, input.sourceId]);

// Entries that an earlier attempt already posted, by their source.
async function replays(tx: Tx, permitted: SQL<boolean>, inputs: Entry[]) {
	const rows = await tx
		.select({
			id: entries.id,
			sourceType: entries.sourceType,
			sourceId: entries.sourceId,
			fingerprint: entries.fingerprint,
		})
		.from(entries)
		.where(
			and(
				permitted,
				sql`(${entries.sourceType},${entries.sourceId}) in (select * from unnest(${sql.param(inputs.map((i) => i.sourceType))}::text[],${sql.param(inputs.map((i) => i.sourceId))}::text[]))`,
			),
		);
	const found = new Map(rows.map((row) => [sourceOf(row), row]));
	for (const input of inputs) {
		const prior = found.get(sourceOf(input));
		if (prior && prior.fingerprint !== digestOf(input))
			throw new AccountingError("This source already has a different posting.");
	}
	return found;
}

// Posts any number of entries with the same few statements.
async function writeEntries(
	tx: Tx,
	actor: Poster | System,
	items: Item[],
	right: PostingRight = "accounting.post",
) {
	if (!items.length) return [];
	const kinds = new Set(
		items.map(({ input }) =>
			input.kind === "adjustment" || input.kind === "reversal"
				? "accounting.correct"
				: right,
		),
	);
	// The office the source acted for, when it gives this right as well.
	if (!("system" in actor))
		actor = under(actor, [...kinds], undefined, actor.officeId);
	const by = "system" in actor ? undefined : actor;
	const permitted = sql<boolean>`(${sql.join(
		[...kinds].map((action) => permittedFor(actor, action)),
		sql` and `,
	)})`;
	for (const { input } of items) {
		const invalid = balanceError(input.lines);
		if (invalid) throw new AccountingError(invalid);
	}
	const prior = await replays(
		tx,
		permitted,
		items.map((item) => item.input),
	);
	const fresh = items.filter((item) => !prior.has(sourceOf(item.input)));
	const posted = new Map<string, string>();
	if (fresh.length) {
		const periods = await requireOpenPeriods(
			tx,
			permitted,
			fresh.map((item) => item.input.accountingDate),
		);
		const resolve = await resolveLines(
			tx,
			permitted,
			fresh.flatMap((item) => (item.original ? [] : [item.input])),
		);
		const rows = fresh.map((item) => ({
			...item,
			key: sourceOf(item.input),
			period: periods.get(item.input.accountingDate)?.id,
			snapshots: item.original ?? resolve(item.input),
		}));
		const evidence = rows.some((r) => r.input.evidenceVersionId)
			? sql`(x.evidence_version_id is null or exists(select 1 from ${documentVersions} where ${documentVersions.id}=x.evidence_version_id and ${"sessionId" in actor ? attachable(actor, "journal") : sql`false`}))`
			: sql`true`;
		const { rows: saved } = await tx.execute<{
			id: string;
			source_type: string;
			source_id: string;
		}>(sql`
 insert into ${entries}
 (source_type,source_id,fingerprint,line_count,kind,currency,period_id,accounting_date,service_date,payment_date,import_date,
 reference,memo,evidence_version_id,reversal_of,recurring_from,frequency,actor_id,office_id)
 select x.source_type,x.source_id,x.fingerprint,x.line_count,x.kind,x.currency,x.period_id,x.accounting_date,x.service_date,x.payment_date,x.import_date,
 x.reference,x.memo,x.evidence_version_id,x.reversal_of,x.recurring_from,x.frequency,${by?.userId ?? null},${by?.officeId ?? null}::uuid
 from jsonb_to_recordset(${JSON.stringify(
		rows.map(({ input, period, snapshots, reversalOf, recurringFrom }) => ({
			source_type: input.sourceType,
			source_id: input.sourceId,
			fingerprint: digestOf(input),
			line_count: snapshots.length,
			kind: input.kind,
			currency: input.currency,
			period_id: period,
			accounting_date: input.accountingDate,
			service_date: input.serviceDate,
			payment_date: input.paymentDate,
			import_date: input.importDate,
			reference: input.reference,
			memo: input.memo,
			evidence_version_id: input.evidenceVersionId,
			reversal_of: reversalOf,
			recurring_from: recurringFrom,
			frequency: input.frequency,
		})),
 )}::jsonb) x(source_type text,source_id text,fingerprint text,line_count integer,kind text,currency text,period_id uuid,
 accounting_date date,service_date date,payment_date date,import_date date,reference text,memo text,evidence_version_id uuid,reversal_of uuid,recurring_from uuid,frequency text)
 where ${permitted} and ${evidence}
 on conflict do nothing returning id,source_type,source_id`);
		for (const row of saved)
			posted.set(
				sourceOf({ sourceType: row.source_type, sourceId: row.source_id }),
				row.id,
			);
		const missed = rows.filter((row) => !posted.has(row.key));
		if (missed.length) {
			// Another request may have posted the same source meanwhile.
			const existing = await replays(
				tx,
				permitted,
				missed.map((row) => row.input),
			);
			if (existing.size !== missed.length)
				throw new AccountingError(
					"Check access to the entry and its evidence.",
				);
			for (const [key, row] of existing) prior.set(key, row);
		}
		const written = rows.filter((row) => posted.has(row.key));
		const lineRows = written.flatMap((row) =>
			row.snapshots.map((line, index) => ({
				entry_id: posted.get(row.key),
				position: index + 1,
				fund_id: line.fundId,
				fund_code: line.fundCode,
				fund_name: line.fundName,
				account_id: line.accountId,
				account_code: line.accountCode,
				account_name: line.accountName,
				purpose: line.purpose,
				side: line.side,
				cents: line.cents,
				property_id: line.propertyId,
				payer_id: line.payerId,
				vendor_id: line.vendorId,
				memo: line.memo,
			})),
		);
		if (lineRows.length) {
			const result = await tx.execute(sql`insert into ${lines}
 (entry_id,position,fund_id,fund_code,fund_name,account_id,account_code,account_name,purpose,side,cents,property_id,payer_id,vendor_id,memo)
 select x.* from jsonb_to_recordset(${JSON.stringify(lineRows)}::jsonb) x(entry_id uuid,position integer,fund_id uuid,fund_code text,fund_name text,
 account_id uuid,account_code text,account_name text,purpose text,side text,cents bigint,property_id uuid,payer_id uuid,vendor_id uuid,memo text) where ${permitted}`);
			if (result.rowCount !== lineRows.length)
				throw new AccountingError(unavailable);
			await appendAuditEvents(
				tx,
				written.map(({ key, input, period, snapshots, reversalOf }) => ({
					actor: by
						? createAuditActor("user", by.userId)
						: createAuditActor("system"),
					action: "accounting.journal.post",
					subject: createAuditSubject("entry", posted.get(key) ?? ""),
					outcome: "success",
					metadata: {
						officeId: by?.officeId ?? null,
						kind: input.kind,
						periodId: period ?? null,
						lineCount: snapshots.length,
						reversalOf: reversalOf ?? null,
					},
				})),
			);
		}
	}
	return items.map(({ input }) => {
		const key = sourceOf(input);
		const id = posted.get(key);
		if (id) return { id, replayed: false };
		const earlier = prior.get(key);
		if (!earlier) throw new AccountingError(unavailable);
		return { id: earlier.id, replayed: true };
	});
}
const writeEntry = async (
	tx: Tx,
	actor: Poster,
	input: Entry,
	options: Omit<Item, "input"> = {},
) => (await writeEntries(tx, actor, [{ input, ...options }]))[0];

// Source modules authorize their own records and call this in the same transaction.
// The journal rechecks the actor's posting permission, including on a retry.
export async function postEntry(tx: Tx, actor: Poster, input: EntryInput) {
	return (await postEntries(tx, actor, [input]))[0];
}
// What a bank line is, when the bank or a rule of the treasurer says it. The
// database takes an entry without an author from nowhere else.
export async function postItself(
	tx: Tx,
	input: EntryInput & { sourceType: "bank-line" },
) {
	const entry = entrySchema.parse(input);
	return (await writeEntries(tx, system, [{ input: entry }]))[0];
}
// Approving a bill is the decision, and its entry is what follows from it. The
// journal rechecks the right to approve, and takes nothing but the bill.
export async function postApproved(
	tx: Tx,
	actor: Actor,
	input: EntryInput & { sourceType: "payable"; kind: "source" },
) {
	const entry = entrySchema.parse(input);
	return (
		await writeEntries(tx, actor, [{ input: entry }], "accounting.approve")
	)[0];
}
// What somebody types in. A date before the books start is more often a slip
// than an entry, except for the opening balances.
export async function postManual(
	tx: Tx,
	actor: Actor,
	{ requestId, ...entry }: z.infer<typeof manualSchema>,
) {
	const [first] = await tx
		.select({ day: min(fiscalPeriods.startsOn) })
		.from(fiscalPeriods)
		.where(can(actor, "accounting.view"));
	if (
		entry.kind !== "opening" &&
		first?.day &&
		entry.accountingDate < first.day
	)
		throw new AccountingError(
			`The books start on ${first.day}. Enter earlier amounts as opening balances.`,
		);
	return postEntry(tx, actor, {
		...entry,
		sourceType: "manual",
		sourceId: requestId,
	});
}
// The same for many records, such as the rows of an import. Each needs a source
// of its own.
export async function postEntries(tx: Tx, actor: Poster, inputs: EntryInput[]) {
	const items = inputs.map((input) => ({ input: entrySchema.parse(input) }));
	if (
		items.some(
			({ input }) =>
				input.kind === "reversal" ||
				["reversal", "occurrence"].includes(input.sourceType),
		)
	)
		throw new AccountingError("Use the linked entry action.");
	if (new Set(items.map(({ input }) => sourceOf(input))).size !== items.length)
		throw new AccountingError("Each posting needs its own source.");
	return writeEntries(tx, actor, items);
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
	actor = under(actor, "accounting.post");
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
		const [previous] = (await replays(tx, permitted, [input])).values();
		if (previous) return { id: previous.id, replayed: true };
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
			if (!permissions)
				throw new AccountingError(needsRight("accounting.view"));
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
						visibleVersion(actor, "journal"),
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
				.where(and(view, attachable(actor, "journal")))
				.orderBy(desc(documentVersions.createdAt));
			const transfers = await findTransfers(tx, view);
			return {
				permissions,
				evidence,
				entries: records.map((entry) => ({
					...entry,
					// It only moves money between our own accounts.
					moves: transfers.has(entry.id),
					lines: grouped.get(entry.id) ?? [],
				})),
			};
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}
