import { randomUUID } from "node:crypto";
import { and, desc, eq, ilike, or, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import {
	archiveRecords as archive,
	association,
	fiscalPeriods,
	funds,
	invoices,
	journalEntries,
	ledgerAccounts,
	people,
	postingMappings,
	properties,
	propertyRelationships,
	receipts,
	rosterPreviews,
	migrationRuns as runs,
	migrationSources as sources,
	vendors,
} from "#/db/schema";
import { type Actor, can } from "../access/access-sql.server";
import { postEntry } from "../accounting/journal.server";
import {
	fingerprint,
	hash,
	lockBilling,
	policy,
	recipient,
	type Tx,
} from "../billing/context.server";
import { invoicePdf, originals } from "../billing/paper.server";
import {
	access,
	audit,
	author,
	check,
	type Database,
	grids,
	store,
} from "./files.server";
import {
	categories,
	columns,
	type HistoryAction,
	type Options,
	type Totals,
} from "./history-model";
import { evaluate } from "./preview.server";

type Books = typeof originals;
type SourceFiles = typeof store;
type Table = Awaited<ReturnType<typeof grids>>;
type Context = {
	tx: Tx;
	a: Actor;
	allowed: SQL<boolean>;
	options: Options;
	data: Table;
	files: SourceFiles;
	books: Books;
	keys: string[];
	today: string;
};
type Row = typeof archive.$inferInsert;
const key = (text: string) => text.trim().toLowerCase();
const valid = (s: string) =>
	z.iso.date().safeParse(s).success && !s.startsWith("0000");
const empty = (): Totals => ({
	rows: 0,
	skipped: 0,
	lots: 0,
	people: 0,
	counts: {},
	attachments: 0,
	debits: "0",
	credits: "0",
	invoices: "0",
});
const permission = (a: Actor, actions: string[]) =>
	sql<boolean>`(${access(a)} and ${sql.join(
		actions.map((action) => can(a, action)),
		sql` and `,
	)})`;
async function roster(c: Context) {
	const { tx, a, options, data, allowed } = c;
	const { plan } = options;
	check(plan.type === "roster");
	const [preview] = await tx
		.select()
		.from(rosterPreviews)
		.where(
			and(
				allowed,
				eq(rosterPreviews.sourceId, options.sourceId),
				eq(rosterPreviews.id, plan.previewId),
			),
		)
		.for("share");
	check(
		preview?.confirmedAt && preview.controls,
		"Confirm the roster preview first.",
	);
	const current = await evaluate(tx, a, preview, data);
	check(
		!current.changed &&
			!current.unresolved &&
			fingerprint(preview.controls) === fingerprint(current.controls),
		"Roster changed. Confirm a fresh preview.",
	);
	const rows = current.rows.filter((r) => r.decision?.kind !== "skip");
	check(rows.length, "No owners selected.");
	const blockers: string[] = [];
	const prior = await tx
		.select({
			external: archive.external,
			person: archive.person,
			personId: archive.personId,
		})
		.from(archive)
		.where(and(allowed, eq(archive.category, "owner")));
	const active = await tx
		.select({ id: propertyRelationships.propertyId })
		.from(propertyRelationships)
		.where(
			and(
				allowed,
				sql`${propertyRelationships.role} in ('owner','vacancy') and (${propertyRelationships.endsOn} is null or ${propertyRelationships.endsOn}>${options.cutover})`,
			),
		);
	for (const row of rows) {
		if (row.propertyId && active.some((r) => r.id === row.propertyId))
			blockers.push(
				`Row ${row.number}: review existing title separately. Import all co-owners together.`,
			);
		const starts = row.startsOn || plan.effective;
		if (!starts || !valid(starts) || starts > options.cutover)
			blockers.push(
				`Row ${row.number}: set an ownership date through cutover.`,
			);
		if (
			prior.some(
				(r) =>
					r.external === row.source ||
					(r.person === row.person && r.personId !== row.match),
			)
		)
			blockers.push(
				`Row ${row.number}: source ID already imported or person needs a verified match.`,
			);
	}
	const totals = {
		...empty(),
		rows: rows.length,
		counts: { owner: rows.length },
		lots: current.controls.lots,
		people: current.controls.people,
		skipped: current.controls.skipped,
	};
	async function write(runId: string) {
		check(plan.type === "roster");
		const lots = new Map<string, string>(),
			parties = new Map<string, string>();
		const createdBy = a.userId;
		for (const row of rows) {
			let propertyId = row.propertyId ?? lots.get(key(row.lot));
			if (!propertyId) {
				propertyId = randomUUID();
				await tx.insert(properties).values({
					id: propertyId,
					lotId: row.lot,
					streetAddress: row.street,
					status: "active",
					createdBy,
				});
				lots.set(key(row.lot), propertyId);
			}
			let personId = row.match ?? parties.get(row.person);
			if (!personId) {
				personId = randomUUID();
				await tx.insert(people).values({
					id: personId,
					name: row.name,
					kind: plan.kind,
					email: row.email || null,
					phone: row.phone || null,
					mailingAddress: row.mailing || null,
					createdBy,
				});
				parties.set(row.person, personId);
			}
			const startsOn = row.startsOn || plan.effective;
			check(startsOn);
			await tx.insert(propertyRelationships).values({
				id: randomUUID(),
				personId,
				propertyId,
				role: "owner",
				residence: "unknown",
				startsOn,
				createdBy,
			});
			await tx.insert(archive).values({
				runId,
				category: "owner",
				external: row.source,
				row: row.number,
				label: row.name,
				day: startsOn,
				details: row.street,
				lot: row.lot,
				person: row.person,
				personId,
				propertyId,
			});
		}
	}
	return {
		totals,
		blockers,
		write,
		financial: false,
		signature: current.snapshot,
	};
}
type Line = Record<(typeof columns)[number], string>;
type Posting = {
	debit: string;
	credit: string;
	fundId: string;
	day: string;
	cents: number;
	property?: string;
};
async function post(c: Context, row: Row, line: Line, p: Posting) {
	const { tx, a, today, allowed, books, keys } = c;
	const id = randomUUID(),
		{ fundId, day, cents } = p;
	const invoice = row.category === "invoice",
		credit = row.category === "credit";
	const propertyId = row.propertyId ?? undefined,
		payerId = row.personId ?? undefined;
	const entry = await postEntry(tx, a, {
		sourceType: invoice ? "invoice" : credit ? "receipt" : "migration",
		sourceId: id,
		kind: row.category === "opening" ? "opening" : "source",
		currency: "USD",
		accountingDate: day,
		importDate: today,
		reference: row.external,
		lines: [
			{
				side: "debit",
				fundId,
				cents,
				...(invoice
					? { purpose: "receivables", propertyId, payerId }
					: { accountId: p.debit }),
			},
			{
				side: "credit",
				fundId,
				cents,
				...(credit
					? { purpose: "unapplied", propertyId, payerId }
					: { accountId: p.credit }),
			},
		],
	});
	row.entryId = entry.id;
	if (!invoice && !credit) return;
	check(propertyId && payerId);
	const person = await recipient(tx, allowed, payerId);
	const common = {
		...author(a),
		id,
		fundId,
		propertyId,
		payerId,
		imported: true,
		fingerprint: fingerprint(line),
	};
	if (credit) {
		await tx.insert(receipts).values({
			...common,
			entryId: entry.id,
			kind: "external",
			reference: row.external,
			receivedOn: row.day,
			amount: cents,
			creditDelta: cents,
			payer: person,
			reason: "Imported unapplied balance",
		});
		row.receiptId = id;
		return;
	}
	const settings = await lockBilling(tx, allowed);
	const current = await policy(tx, allowed);
	check(settings.name && settings.remit && current && p.property);
	const [bill] = await tx
		.insert(invoices)
		.values({
			...common,
			issueDate: row.day,
			items: [
				{
					kind: "other",
					description: `Imported balance · ${row.external} · ${row.label}`,
					quantity: 1000,
					unitCents: cents,
					accountId: p.credit,
				},
			],
			installments: [{ dueOn: line.due, cents }],
			totalCents: cents,
			snapshot: {
				association: settings.name,
				remittance: settings.remit,
				policy: { ...current.settings, title: "Imported balance" },
				property: p.property,
				recipient: person,
				delivery: "Private copy",
				terms: line.details || "See original terms",
				reminders: "None scheduled",
			},
		})
		.returning();
	const issuedAt = new Date(),
		pdfKey = books.createKey("invoices");
	const bytes = await invoicePdf(bill, issuedAt);
	await books.putObject(pdfKey, bytes);
	keys.push(pdfKey);
	const [saved] = await tx
		.update(invoices)
		.set({ issuedAt, pdfKey, pdfHash: hash(bytes), entryId: entry.id })
		.where(and(allowed, eq(invoices.id, id)))
		.returning({ id: invoices.id });
	check(saved);
	row.invoiceId = id;
}
async function records(c: Context) {
	const { tx, a, data, options, files } = c;
	const { plan, cutover, strategy } = options;
	check(plan.type === "records");
	const sheet = data[plan.sheet]?.data;
	const indices = Object.values(plan.mapping);
	check(
		sheet?.[plan.header] &&
			new Set(indices).size === indices.length &&
			indices.every((i) => i < sheet[plan.header].length),
		"Check the header and selected columns.",
	);
	const lines = sheet.slice(plan.header + 1).flatMap((cells, i) =>
		cells.some((x) => x.trim())
			? [
					{
						number: i + plan.header + 2,
						line: Object.fromEntries(
							columns.map((k) => [
								k,
								cells[plan.mapping[k] ?? -1]?.trim() ?? "",
							]),
						) as Line,
					},
				]
			: [],
	);
	check(lines.length, "No data rows.");
	const opening = strategy === "opening";
	const posts = (kind: string) =>
		["invoice", "credit", "opening", "journal"].includes(kind) ||
		(!opening && kind === "payment");
	const financial = lines.some((r) => posts(r.line.category));
	const vendor = lines.some((r) => r.line.category === "vendor");
	const gate = permission(a, [
		"properties.view",
		...(financial ? ["accounting.view", "accounting.post"] : []),
		...(vendor ? ["vendors.view", "vendors.correct"] : []),
	]);
	const [settings] = await tx.select().from(association).where(gate);
	check(settings, "Check accounting or vendor access for these rows.");
	const prior = await tx.select().from(archive).where(gate);
	const known = new Set(
		prior.map((r) => JSON.stringify([r.category, r.external])),
	);
	const permitted = financial ? gate : sql<boolean>`false`;
	const accounts = await tx
		.select()
		.from(ledgerAccounts)
		.where(and(permitted, eq(ledgerAccounts.active, true)))
		.orderBy(ledgerAccounts.id);
	const maps = await tx
		.select()
		.from(postingMappings)
		.where(permitted)
		.orderBy(postingMappings.id);
	const chart = await tx
		.select()
		.from(funds)
		.where(and(permitted, eq(funds.active, true)))
		.orderBy(funds.id);
	const periods = await tx
		.select()
		.from(fiscalPeriods)
		.where(and(permitted, eq(fiscalPeriods.locked, false)))
		.orderBy(fiscalPeriods.id);
	const billing = financial ? await policy(tx, gate) : null;
	const lots = await tx
		.select()
		.from(properties)
		.where(and(gate, eq(properties.status, "active")))
		.orderBy(properties.id);
	const partners = vendor ? await tx.select().from(vendors).where(gate) : [];
	const attachments = await tx
		.select({ id: sources.id, digest: sources.digest, bytes: sources.bytes })
		.from(sources)
		.where(and(gate, eq(sources.kind, "reference")));
	const checked = new Set<string>(),
		names = new Set(partners.map((r) => key(r.legalName)));
	const rows: { row: Row; line: Line; posting?: Posting }[] = [];
	const totals = empty(),
		blockers: string[] = [];
	if (
		financial &&
		(
			await tx
				.select({ id: journalEntries.id })
				.from(journalEntries)
				.where(and(gate, sql`${journalEntries.accountingDate}<=${cutover}`))
				.limit(1)
		).length
	)
		blockers.push(
			"Existing postings overlap this cutover. Reconcile the opening ledger before importing.",
		);
	let size = 0;
	for (const { line, number } of lines) {
		const {
			category,
			id,
			date,
			label,
			details,
			lot,
			person,
			fund,
			debit,
			credit,
			due,
			attachment,
		} = line;
		function issue(text: string) {
			blockers.push(`Row ${number}: ${text}`);
		}
		if (!categories.some((k) => k === category)) {
			issue("Choose a supported category.");
			continue;
		}
		const ref = JSON.stringify([category, id]);
		if (
			!id ||
			id.length > 120 ||
			!label ||
			label.length > 200 ||
			!valid(date) ||
			date > cutover ||
			known.has(ref)
		)
			issue("Check source ID, label, date and duplicates.");
		known.add(ref);
		const cents = Number(line.cents);
		if (
			(posts(category) || category === "payment" || line.cents) &&
			(!/^\d+$/.test(line.cents) || !Number.isSafeInteger(cents) || cents <= 0)
		)
			issue("Use positive whole cents.");
		if (category === "vendor") {
			if (names.has(key(label))) issue("Duplicate vendor legal name.");
			names.add(key(label));
		}
		if (
			(category === "opening" && (!opening || date !== cutover)) ||
			(category === "journal" && opening)
		)
			issue("Opening balances and posted history cannot overlap.");
		if (!posts(category) && (fund || debit || credit))
			issue("Remove posting columns from archive-only rows.");
		const home = lots.find((r) => key(r.lotId) === key(lot));
		const owner = prior.find(
			(r) =>
				r.category === "owner" &&
				r.person === person &&
				r.propertyId === home?.id,
		);
		const record: Row = {
			runId: "",
			row: number,
			category,
			day: date,
			external: id,
			label,
			details,
			cents: line.cents ? cents : null,
			person: person || null,
			lot: lot || null,
			propertyId: home?.id,
			personId: owner?.personId,
		};
		if (attachment) {
			const file = attachments.find((r) => r.digest === attachment);
			if (!file) issue("Stage the reference file matching this SHA-256.");
			else {
				if (!checked.has(file.id)) {
					size += file.bytes;
					check(
						size <= 256 * 1024 * 1024,
						"Split references into smaller batches.",
					);
					await files.read(tx, a, file.id);
					checked.add(file.id);
				}
				record.attachmentId = file.id;
			}
		}
		let posting: Posting | undefined;
		if (posts(category)) {
			const invoice = category === "invoice",
				balance = category === "credit";
			const day = opening ? cutover : date;
			const chosen = chart.find((f) => f.code === fund);
			const left = accounts.find((r) => r.code === debit),
				right = accounts.find((r) => r.code === credit);
			if (
				!chosen ||
				!left ||
				!right ||
				debit === credit ||
				!periods.some((p) => p.startsOn <= day && p.endsOn >= day)
			)
				issue(
					"Choose an active fund, distinct account codes and an open period.",
				);
			else {
				const control = (purpose: string) =>
					maps.find((r) => r.fundId === chosen.id && r.purpose === purpose)
						?.accountId;
				const ar = control("receivables"),
					unapplied = control("unapplied");
				if (
					invoice &&
					(ar !== left.id ||
						left.kind !== "asset" ||
						right.kind !== (opening ? "equity" : "income") ||
						!valid(due) ||
						due < date ||
						!settings.displayName ||
						!settings.remittanceAddress ||
						!billing)
				)
					issue("Check receivables, offset, due date and billing setup.");
				if (
					balance &&
					(unapplied !== right.id ||
						right.kind !== "liability" ||
						left.kind !== (opening ? "equity" : "asset"))
				)
					issue("Check unapplied credit and offset accounts.");
				if ((invoice || balance) && !owner?.personId)
					issue("Match an imported lot and owner ID first.");
				if (
					(!invoice && left.id === ar) ||
					right.id === ar ||
					(!balance && right.id === unapplied) ||
					left.id === unapplied
				)
					issue(
						"Receivables and unapplied credit require individual open balances.",
					);
				if (
					category === "opening" &&
					![left.kind, right.kind].includes("equity")
				)
					issue("Opening balances need an equity offset.");
				posting = {
					day,
					fundId: chosen.id,
					debit: left.id,
					credit: right.id,
					cents,
					property: home ? `${home.lotId} · ${home.streetAddress}` : undefined,
				};
			}
			if (Number.isSafeInteger(cents) && cents > 0) {
				totals.debits = String(BigInt(totals.debits) + BigInt(cents));
				if (invoice)
					totals.invoices = String(BigInt(totals.invoices) + BigInt(cents));
				if (balance)
					totals.credits = String(BigInt(totals.credits) + BigInt(cents));
			}
		}
		totals.counts[category] = (totals.counts[category] ?? 0) + 1;
		rows.push({ line, row: record, posting });
	}
	totals.rows = rows.length;
	totals.attachments = checked.size;
	async function write(runId: string) {
		for (const { line, row, posting } of rows) {
			row.runId = runId;
			if (row.category === "vendor") {
				const [v] = await tx
					.insert(vendors)
					.values({
						...author(a),
						legalName: row.label,
						displayName: row.label,
						contacts: "",
						preferred: "",
						terms: "",
						assignments: "",
						notes: row.details,
					})
					.returning({ id: vendors.id });
				row.vendorId = v.id;
			}
			if (posting) await post({ ...c, allowed: gate }, row, line, posting);
			await tx.insert(archive).values(row);
		}
	}
	const signature = fingerprint({
		rows,
		settings: [settings.displayName, settings.remittanceAddress],
		accounts,
		maps,
		chart,
		periods,
		billing,
	});
	return { totals, blockers, write, financial, signature };
}
export async function migrateHistory(
	db: Database,
	a: Actor,
	input: HistoryAction,
	files = store,
	books = originals,
) {
	const keys: string[] = [];
	try {
		return await db.transaction(
			async (tx) => {
				const allowed =
					input.kind !== "resolve" && input.options.plan.type === "roster"
						? permission(a, ["properties.correct"])
						: access(a);
				const settings = await lockBilling(tx, allowed);
				if (input.kind === "resolve") {
					const [updated] = await tx
						.update(archive)
						.set({
							resolvedAt: new Date(),
							resolvedBy: a.userId,
							resolution: input.reason,
						})
						.where(
							and(
								allowed,
								eq(archive.id, input.id),
								eq(archive.category, "request"),
								sql`${archive.resolvedAt} is null`,
							),
						)
						.returning({ id: archive.id });
					check(updated);
					await audit(tx, a, "archive_record", updated.id, "resolve");
					return null;
				}
				const { options } = input;
				const { sourceId, plan, cutover, strategy } = options;
				check(cutover <= settings.today, "Cutover must not be in the future.");
				const history = await tx.select().from(runs).where(allowed);
				const segment =
					plan.type === "roster" ? "roster" : `sheet-${plan.sheet}`;
				const prior = history.find(
					(r) => r.sourceId === sourceId && r.segment === segment,
				);
				if (prior) {
					check(
						fingerprint(prior.options) === fingerprint(options),
						"This source segment is already applied.",
					);
					return {
						totals: prior.totals,
						snapshot: prior.snapshot,
						blockers: [],
						id: prior.id,
					};
				}
				check(
					history.every(
						(r) =>
							r.options.strategy === strategy && r.options.cutover === cutover,
					),
					"The first applied batch fixed the migration strategy and cutover.",
				);
				const { bytes, source } = await files.read(tx, a, sourceId);
				const data = await grids(source.kind, bytes);
				const c = {
					tx,
					a,
					allowed,
					options,
					data,
					files,
					books,
					keys,
					today: settings.today,
				};
				const result =
					plan.type === "roster" ? await roster(c) : await records(c);
				const { totals, blockers, financial, signature } = result;
				if (financial && history.some((r) => r.financial))
					blockers.push("A financial worksheet has already been applied.");
				const snapshot = fingerprint({
					digest: source.digest,
					options,
					totals,
					signature,
				});
				if (input.kind === "preview")
					return { totals, snapshot, blockers, id: null };
				const { confirmation } = input;
				check(
					!blockers.length &&
						confirmation.snapshot === snapshot &&
						confirmation.rows === totals.rows &&
						confirmation.debits === totals.debits &&
						confirmation.attachments === totals.attachments,
					"Totals or sources changed. Review again before applying.",
				);
				const [run] = await tx
					.insert(runs)
					.values({
						...author(a),
						sourceId,
						segment,
						options,
						totals,
						snapshot,
						financial,
					})
					.returning({ id: runs.id });
				await result.write(run.id);
				await audit(tx, a, "migration_run", run.id, "apply");
				return { totals, snapshot, blockers, id: run.id };
			},
			{ isolationLevel: "serializable" },
		);
	} catch (error) {
		for (const key of keys) await books.deleteObject(key);
		throw error;
	}
}
export async function archiveData(db: Database, a: Actor, query: string) {
	const gate = access(a);
	const search = `%${query}%`;
	const [grant] = await db
		.select({ ok: association.singleton })
		.from(association)
		.where(gate);
	check(grant);
	return {
		runs: await db
			.select()
			.from(runs)
			.where(gate)
			.orderBy(desc(runs.createdAt)),
		rows: await db
			.select()
			.from(archive)
			.where(
				and(
					gate,
					or(
						...[
							archive.external,
							archive.label,
							archive.category,
							archive.lot,
							archive.person,
							archive.details,
						].map((field) => ilike(field, search)),
					),
				),
			)
			.orderBy(desc(archive.day), archive.id)
			.limit(100),
	};
}
