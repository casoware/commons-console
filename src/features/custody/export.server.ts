import {
	and,
	eq,
	getTableColumns,
	inArray,
	isNotNull,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import { zipSync } from "fflate";
import {
	allocations,
	archiveRecords,
	association,
	auditEvents,
	bankTransactions,
	budgetRevisions,
	funds,
	invoices,
	journalEntries,
	journalLines,
	ledgerAccounts,
	mailboxes,
	mailFiles,
	mailMessages,
	migrationOpening,
	migrationRuns,
	migrationSources,
	offices,
	officeTerms,
	receipts,
	rosterDecisions,
	rosterPreviews,
	statementImports,
	documentVersions as versions,
} from "#/db/schema";
import { boundedBody } from "#/integrations/import-export/csv.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { type Actor, can } from "../access/access-sql.server";
import type { LedgerTransaction as Tx } from "../accounting/setup.server";
import { libraryVersion } from "../documents/publications.server";
import { readTree } from "../documents/tree.server";
import { attachmentStore } from "../mail/attachments.server";
import { readsAny } from "../matters/access.server";
import { matterRecords } from "../matters/matters.server";
import {
	access,
	author,
	check,
	hash,
	sourceStore,
} from "../migration/files.server";
import { ownershipRecords } from "../ownership/ownership.server";
import { dayOf } from "../properties/access.server";
import { votingReader, votingRecords } from "../voting/records.server";
import type { Change, Scope } from "./model";

type Input = Extract<Change, { kind: "prepare" }>;
export const sizeLimit = 64 * 1024 * 1024;
const reduce =
	"Narrow the date range. A package supports 20,000 records, 1,000 attachments and 64 MiB.";
const boxRight = (a: Actor, mailboxId: string | SQLWrapper) =>
	sql<boolean>`(${can(a, "mailbox.view", { mailboxId })} and ${can(a, "mailbox.export", { mailboxId })})`;
export function rights(a: Actor, scope: Scope, mailboxId?: string | null) {
	const nested =
		scope === "finance"
			? sql`${can(a, "accounting.view")} and ${can(a, "accounting.export")}`
			: scope === "history"
				? access(a)
				: scope === "offices"
					? can(a, "access.manage")
					: scope === "documents"
						? can(a, "documents.export")
						: scope === "ownership"
							? can(a, "properties.view")
							: scope === "matters"
								? readsAny(a)
								: scope === "voting"
									? votingReader(a)
									: mailboxId
										? boxRight(a, mailboxId)
										: sql`false`;
	return sql<boolean>`(${can(a, "custody.export")} and ${nested})`;
}
export function allowedBoxes(a: Actor) {
	return sql<boolean>`(${can(a, "custody.export")} and ${boxRight(a, mailboxes.id)})`;
}
export async function bundle(tx: Tx, a: Actor, input: Input, root?: string) {
	const { scope, mailboxId, from, through } = input;
	const allowed = rights(a, scope, mailboxId);
	check(
		from <= through && (scope === "mail") === Boolean(mailboxId),
		"Check dates and mailbox.",
	);
	const [permit] = await tx
		.select({ id: association.singleton })
		.from(association)
		.where(allowed);
	check(permit);
	const day = (field: SQLWrapper) =>
		and(allowed, sql`${field} between ${from}::date and ${through}::date`);
	const instant = (field: SQLWrapper) => day(sql`${dayOf(field)}::date`);
	let records = 0,
		size = 0,
		files = 0;
	const members: Record<string, Uint8Array> = {};
	const manifest: {
		path: string;
		bytes: number;
		sha256: string;
		name?: string;
		records?: number;
	}[] = [];
	const ids: string[] = [];
	const matters: string[] = [];
	function add(path: string, data: Buffer, name?: string, count?: number) {
		size += data.byteLength;
		check(size <= sizeLimit && !members[path], reduce);
		members[path] = data;
		manifest.push({
			path,
			bytes: data.byteLength,
			sha256: hash(data),
			name,
			records: count,
		});
	}
	function table(key: string, values: unknown[]) {
		records += values.length;
		check(records <= 20000, reduce);
		add(
			`${key}.json`,
			Buffer.from(JSON.stringify(values)),
			undefined,
			values.length,
		);
	}
	const attachment = (id: string, bytes: Buffer, name: string) => {
		check(++files <= 1000, reduce);
		add(`files/${id}`, bytes, name);
	};
	async function readPrivate(
		area: "documents" | "invoices" | "statements",
		key: string,
		digest: string,
	) {
		const { body } = await createPrivateFiles([area], root).getObject(key);
		const data = await boundedBody(body, sizeLimit, AbortSignal.timeout(30000));
		check(data.hash === digest);
		return data.bytes;
	}
	const limit = 20001;
	if (scope === "documents") {
		const { searchVector: _search, ...fields } = getTableColumns(versions);
		const docs = await tx
			.select(fields)
			.from(versions)
			.where(and(instant(versions.createdAt), libraryVersion(a)))
			.limit(1001);
		check(docs.length <= 1000, reduce);
		table(
			"versions",
			docs.map(({ storageKey: _key, ...fields }) => fields),
		);
		// Where each document is in the library, and who can open it there.
		const exported = new Set(docs.map((doc) => doc.documentId));
		const tree = await readTree(tx, a);
		table(
			"places",
			[...tree.documents, ...tree.shared]
				.filter((item) => exported.has(item.id))
				.map(({ id, name, path, audience }) => ({
					documentId: id,
					name,
					path,
					audience,
				})),
		);
		for (const doc of docs) {
			ids.push(doc.id);
			const bytes = await readPrivate("documents", doc.storageKey, doc.sha256);
			check(bytes.length === doc.byteCount);
			attachment(doc.id, bytes, doc.name);
		}
	} else if (scope === "mail") {
		check(mailboxId);
		const filter = and(
			instant(mailMessages.receivedAt),
			eq(mailMessages.mailboxId, mailboxId),
			inArray(mailMessages.status, ["received", "sent", "partial"]),
		);
		const messages = await tx
			.select()
			.from(mailMessages)
			.where(filter)
			.limit(1001);
		check(messages.length <= 1000, reduce);
		table("messages", messages);
		const parts = await tx
			.select({ part: mailFiles })
			.from(mailFiles)
			.innerJoin(mailMessages, eq(mailMessages.id, mailFiles.messageId))
			.where(filter)
			.limit(1001);
		table(
			"attachments",
			parts.map(({ part: { storageKey: _key, ...rest } }) => rest),
		);
		const store = attachmentStore(root);
		for (const { part } of parts)
			attachment(part.id, await store.read(part), part.name);
	} else if (scope === "finance") {
		table(
			"chart",
			await tx.select().from(ledgerAccounts).where(allowed).limit(limit),
		);
		table("funds", await tx.select().from(funds).where(allowed).limit(limit));
		const posted = day(journalEntries.accountingDate);
		table(
			"entries",
			await tx.select().from(journalEntries).where(posted).limit(limit),
		);
		const lines = await tx
			.select({ line: journalLines })
			.from(journalLines)
			.innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
			.where(posted)
			.limit(limit);
		table(
			"lines",
			lines.map((r) => r.line),
		);
		table(
			"bank",
			await tx
				.select()
				.from(bankTransactions)
				.where(day(bankTransactions.occurredOn))
				.limit(limit),
		);
		table(
			"budgets",
			await tx
				.select()
				.from(budgetRevisions)
				.where(day(budgetRevisions.yearEnd))
				.limit(limit),
		);
		const statements = await tx
			.select()
			.from(statementImports)
			.where(instant(statementImports.createdAt))
			.limit(limit);
		table(
			"statements",
			statements.map(({ storageKey: _key, ...rest }) => rest),
		);
		for (const row of statements)
			if (row.storageKey)
				attachment(
					row.id,
					await readPrivate("statements", row.storageKey, row.digest),
					row.format,
				);
		const bills = await tx
			.select()
			.from(invoices)
			.where(and(day(invoices.issueDate), isNotNull(invoices.entryId)))
			.limit(limit);
		table(
			"invoices",
			bills.map(({ pdfKey: _key, ...rest }) => rest),
		);
		for (const bill of bills)
			if (bill.pdfKey && bill.pdfHash)
				attachment(
					bill.id,
					await readPrivate("invoices", bill.pdfKey, bill.pdfHash),
					`invoice-${bill.number}.pdf`,
				);
		table(
			"receipts",
			await tx
				.select({
					...getTableColumns(receipts),
					postedOn: journalEntries.accountingDate,
				})
				.from(receipts)
				.innerJoin(journalEntries, eq(journalEntries.id, receipts.entryId))
				.where(day(receipts.receivedOn))
				.limit(limit),
		);
		const applied = await tx
			.select({ row: allocations })
			.from(allocations)
			.innerJoin(receipts, eq(receipts.id, allocations.receiptId))
			.where(day(receipts.receivedOn))
			.limit(limit);
		table(
			"allocations",
			applied.map((r) => r.row),
		);
	} else if (scope === "history") {
		const runs = await tx
			.select()
			.from(migrationRuns)
			.where(instant(migrationRuns.createdAt))
			.limit(limit);
		table("batches", runs);
		const selected = runs.map((r) => r.id);
		const rows = await tx
			.select()
			.from(archiveRecords)
			.where(and(allowed, inArray(archiveRecords.runId, selected)))
			.limit(limit);
		table("archive", rows);
		table(
			"opening",
			await tx
				.select()
				.from(migrationOpening)
				.where(instant(migrationOpening.createdAt)),
		);
		const previews = runs.flatMap((r) =>
			r.options.plan.type === "roster" ? [r.options.plan.previewId] : [],
		);
		table(
			"roster",
			await tx
				.select()
				.from(rosterPreviews)
				.where(and(allowed, inArray(rosterPreviews.id, previews)))
				.limit(limit),
		);
		table(
			"decisions",
			await tx
				.select()
				.from(rosterDecisions)
				.where(and(allowed, inArray(rosterDecisions.previewId, previews)))
				.limit(limit),
		);
		const sources = new Set([
			...runs.map((r) => r.sourceId),
			...rows.flatMap((r) => (r.attachmentId ? [r.attachmentId] : [])),
		]);
		const { storageKey: _key, ...metadata } = getTableColumns(migrationSources);
		table(
			"originals",
			await tx
				.select(metadata)
				.from(migrationSources)
				.where(and(allowed, inArray(migrationSources.id, [...sources]))),
		);
		const files = sourceStore(root);
		for (const id of sources) {
			const { source, bytes } = await files.read(tx, a, id);
			attachment(id, bytes, source.name);
		}
	} else if (scope === "ownership") {
		const parts = await ownershipRecords(tx, a, { from, through }, limit);
		for (const [key, rows] of Object.entries(parts)) table(key, rows);
	} else if (scope === "matters") {
		const { files: papers, ...parts } = await matterRecords(
			tx,
			a,
			{ from, through },
			limit,
		);
		for (const [key, rows] of Object.entries(parts)) table(key, rows);
		matters.push(...parts.matters.map((m) => m.id));
		for (const paper of papers) {
			ids.push(paper.id);
			const bytes = await readPrivate(
				"documents",
				paper.storageKey,
				paper.sha256,
			);
			attachment(paper.id, bytes, paper.name);
		}
	} else if (scope === "voting") {
		const { files: papers, ...parts } = await votingRecords(
			tx,
			a,
			{ from, through },
			limit,
		);
		for (const [key, rows] of Object.entries(parts)) table(key, rows);
		for (const paper of papers) {
			ids.push(paper.id);
			const bytes = await readPrivate(
				"documents",
				paper.storageKey,
				paper.sha256,
			);
			attachment(paper.id, bytes, paper.name);
		}
	} else {
		table(
			"offices",
			await tx.select().from(offices).where(allowed).limit(limit),
		);
		table(
			"terms",
			await tx
				.select()
				.from(officeTerms)
				.where(instant(officeTerms.startsAt))
				.limit(limit),
		);
		table(
			"audit",
			await tx
				.select({
					id: auditEvents.id,
					time: auditEvents.createdAt,
					actor: auditEvents.actorId,
					action: auditEvents.action,
					subject: auditEvents.subjectId,
					office: sql<string>`${auditEvents.metadata}->>'officeId'`,
				})
				.from(auditEvents)
				.where(
					and(
						instant(auditEvents.createdAt),
						sql`(${auditEvents.action} like 'access.%' or ${auditEvents.action} like 'custody.%')`,
					),
				)
				.limit(limit),
		);
	}
	const createdAt = new Date();
	members["manifest.json"] = Buffer.from(
		JSON.stringify(
			{
				scope,
				mailboxId,
				from,
				through,
				createdAt,
				...author(a),
				records,
				files,
				members: manifest,
			},
			null,
			2,
		),
	);
	const bytes = Buffer.from(zipSync(members, { level: 0 }));
	check(bytes.byteLength <= sizeLimit, reduce);
	return {
		bytes,
		records,
		files,
		versions: ids,
		matters,
		digest: hash(bytes),
	};
}
