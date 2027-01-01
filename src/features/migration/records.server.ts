import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import {
	archiveRecords as archive,
	association,
	deliveryContacts,
	fiscalPeriods,
	funds,
	invoices,
	journalEntries,
	journalLines,
	ledgerAccounts,
	propertyRelationships as links,
	people,
	postingMappings,
	properties,
	receipts,
	migrationRuns as runs,
	migrationSources as sources,
	vendors,
} from "#/db/schema";
import { formatAmount } from "../accounting/journal";
import { postEntry } from "../accounting/journal.server";
import {
	fingerprint,
	hash,
	lockBilling,
	policy,
	recipient,
} from "../billing/context.server";
import { invoicePdf } from "../billing/paper.server";
import { currentLink } from "../properties/access.server";
import {
	add,
	type Batch,
	type Context,
	empty,
	permission,
} from "./batch.server";
import {
	choose,
	columnsOf,
	given,
	groupBy,
	key,
	readCents,
	readDate,
	readField,
	sourceText,
	streetKey,
} from "./cells";
import { author, check, widest } from "./files.server";
import {
	type Category,
	type Charge,
	type Column,
	categories,
	charges,
	columns,
	type Outcome,
} from "./history-model";

type Row = typeof archive.$inferInsert;
type Line = Record<Column, string>;
type Part = { charge: Charge; cents: number; account?: string };
type Posting = {
	debit: string;
	credit: string;
	fundId: string;
	day: string;
	due: string;
	cents: number;
	parts: Part[];
	property?: string;
};
const money = ["invoice", "credit", "opening", "journal", "payment"];
// Number the invoices of a rehearsal far from the real sequence. A sequence
// does not roll back, so a rehearsal must not draw from it.
const rehearsed = 2_000_000_000;

async function post(c: Context, row: Row, line: Line, p: Posting) {
	const { tx, a, today, allowed, books, keys, created } = c;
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
			...p.parts.map((part) => ({
				side: "credit" as const,
				fundId,
				cents: part.cents,
				memo: p.parts.length > 1 ? charges[part.charge] : undefined,
				...(credit
					? { purpose: "unapplied" as const, propertyId, payerId }
					: { accountId: part.account ?? p.credit }),
			})),
		],
	});
	created.entries++;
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
		created.credits++;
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
			...(c.rehearsal ? { number: rehearsed + created.invoices } : {}),
			issueDate: row.day,
			items: p.parts.map((part) => ({
				kind: "other" as const,
				description: `${part.charge === "assessment" ? "Imported balance" : charges[part.charge]} · ${row.external} · ${row.label}`,
				quantity: 1000,
				unitCents: part.cents,
				accountId: part.account ?? p.credit,
			})),
			installments: [{ dueOn: p.due, cents }],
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
	created.invoices++;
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

// The file named in a cell. Exports often give a path or a link.
const basename = (text: string) => key(text.split(/[\\/]/).pop() ?? text);

export async function records(c: Context): Promise<Batch> {
	const { tx, a, data, options, files, created } = c;
	const { plan, cutover, strategy } = options;
	check(plan.type === "records" && cutover && strategy);
	const sheet = data[plan.sheet]?.data;
	check(
		sheet?.[plan.header] &&
			plan.mapping.category !== undefined &&
			plan.mapping.id !== undefined &&
			Object.values(plan.mapping).every((from) =>
				columnsOf(from).every((i) => i < widest(sheet)),
			),
		"Check the header and selected columns. Record type and ID are required.",
	);
	const order = plan.dates;
	const exceptions = new Map((plan.rows ?? []).map((r) => [r.row, r]));
	const lines = sheet.slice(plan.header + 1).flatMap((cells, i) => {
		if (!cells.some((x) => x.trim())) return [];
		const line = Object.fromEntries(
			(Object.keys(columns) as Column[]).map((k) => [
				k,
				readField(cells, plan.mapping[k]),
			]),
		) as Line;
		return [
			{
				number: i + plan.header + 2,
				line,
				word:
					plan.type === "records" && plan.mapping.category !== undefined
						? sourceText(cells, plan.mapping.category)
						: "",
				category: choose("category", line.category) as Category | "skip" | null,
			},
		];
	});
	check(lines.length, "No data rows.");
	const opening = strategy === "opening";
	const posts = (kind: string) =>
		["invoice", "credit", "opening", "journal"].includes(kind) ||
		(!opening && kind === "payment");
	const financial = lines.some((r) => r.category && posts(r.category));
	const vendor = lines.some((r) => r.category === "vendor");
	const gate = permission(a, [
		...(financial ? ["accounting.view", "accounting.post"] : []),
		...(vendor ? ["vendors.view", "vendors.correct"] : []),
	]);
	const [settings] = await tx.select().from(association).where(gate);
	check(settings, "Check accounting or vendor access for these rows.");
	const prior = await tx
		.select()
		.from(archive)
		.where(and(gate, isNull(archive.undoneAt)));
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
	const owners = await tx
		.select({
			property: links.propertyId,
			person: people.id,
			name: people.name,
			primary: sql<boolean>`exists(select 1 from ${deliveryContacts} where ${deliveryContacts.relationshipId}=${links.id} and ${deliveryContacts.primary})`,
		})
		.from(links)
		.innerJoin(people, eq(people.id, links.personId))
		.where(and(gate, eq(links.role, "owner"), currentLink))
		.orderBy(asc(links.createdAt), asc(links.id));
	const partners = vendor ? await tx.select().from(vendors).where(gate) : [];
	const attachments = await tx
		.select({
			id: sources.id,
			digest: sources.digest,
			bytes: sources.bytes,
			name: sources.name,
			label: sources.label,
		})
		.from(sources)
		.where(and(gate, eq(sources.kind, "reference")));
	const [origin] = await tx
		.select({ label: sources.label })
		.from(sources)
		.where(and(gate, eq(sources.id, options.sourceId)));
	check(origin);
	const byLot = new Map(lots.map((r) => [key(r.lotId), r]));
	const byStreet = groupBy(lots, (r) => streetKey(r.streetAddress));
	const holders = groupBy(owners, (r) => r.property);
	// Owners in the order their sources list them.
	const listed = new Map(
		(
			await tx
				.select({ property: archive.propertyId, person: archive.personId })
				.from(archive)
				.innerJoin(runs, eq(runs.id, archive.runId))
				.where(
					and(gate, isNull(archive.undoneAt), eq(archive.category, "owner")),
				)
				.orderBy(asc(runs.createdAt), asc(archive.row), asc(archive.external))
		).map((r, rank) => [`${r.property}/${r.person}`, rank]),
	);
	const general = new Set<string>();
	const checked = new Set<string>(),
		names = new Set(partners.map((r) => key(r.legalName)));
	const rows: { row: Row; line: Line; posting?: Posting }[] = [];
	const outcomes: Outcome[] = [];
	const totals = empty(),
		blockers: string[] = [];
	// Postings of other origin through the cutover would be counted twice. One that
	// was entered and reversed again leaves no balance and does not matter.
	if (
		financial &&
		(
			await tx
				.select({ account: journalLines.accountId })
				.from(journalLines)
				.innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
				.where(
					and(
						gate,
						sql`${journalEntries.accountingDate}<=${cutover}`,
						sql`not exists(select 1 from ${archive} where ${archive.entryId} in (${journalEntries.id},${journalEntries.reversalOf}))`,
					),
				)
				.groupBy(
					journalLines.fundId,
					journalLines.accountId,
					journalLines.propertyId,
					journalLines.payerId,
				)
				.having(
					sql`sum(case when ${journalLines.side}='debit' then ${journalLines.cents} else -${journalLines.cents} end)<>0`,
				)
				.limit(1)
		).length
	)
		blockers.push(
			"Other postings exist on or before this cutover. Reconcile them before importing.",
		);
	let size = 0;
	for (const { line, number, category, word } of lines) {
		const { id, label, details, lot, person, fund, attachment } = line;
		const outcome: Outcome = {
			row: number,
			label: [id, line.street || lot, label].filter(Boolean).join(" · "),
			outcome: "",
			notes: [],
			issues: [],
		};
		outcomes.push(outcome);
		const issue = (text: string) => {
			outcome.issues.push(text);
			blockers.push(`Row ${number}: ${text}`);
		};
		const leave = (reason: string) => {
			outcome.outcome = `Left out · ${reason}`;
			totals.skipped++;
		};
		const exception = exceptions.get(number);
		if (exception && "skip" in exception) {
			leave(exception.skip);
			continue;
		}
		if (category === "skip") {
			leave(word || "Not selected");
			continue;
		}
		if (!category) {
			issue(
				line.category
					? `Choose a record type for "${line.category}".`
					: "Choose a record type.",
			);
			continue;
		}
		const amount = line.cents
			? /^\d{1,16}$/.test(line.cents)
				? BigInt(line.cents)
				: null
			: readCents(line.amount).value;
		if (money.includes(category) && amount === 0n) {
			leave("The amount is zero");
			continue;
		}
		const dated = readDate(line.date, order),
			due = readDate(line.due, order);
		// Some exports give only one of the two dates of a charge.
		const day = dated.value ?? (line.date ? null : due.value);
		const text = label || categories[category];
		if (!day)
			issue(line.date ? `Check the date "${line.date}".` : "Add a date.");
		else if (day > cutover) issue("The date is after the cutover.");
		if (!id || id.length > 120 || text.length > 200)
			issue("Check the record ID and description.");
		const ref = JSON.stringify([category, id]);
		if (known.has(ref))
			issue("This record ID is already imported or repeated.");
		known.add(ref);
		const cents = Number(amount ?? 0);
		const sound = Number.isSafeInteger(cents) && cents > 0;
		if (
			(money.includes(category) || line.cents || given(line.amount)) &&
			!sound
		)
			issue("Use a positive amount in dollars and cents.");
		if (category === "vendor") {
			if (names.has(key(label))) issue("Duplicate vendor legal name.");
			names.add(key(label));
		}
		if (
			(category === "opening" && (!opening || day !== cutover)) ||
			(category === "journal" && opening)
		)
			issue("Opening balances and posted history cannot overlap.");
		const fixed = (field: Column) =>
			typeof plan.mapping[field] === "object" &&
			!columnsOf(plan.mapping[field]).length;
		if (
			!posts(category) &&
			(["fund", "debit", "credit", "offset"] as const).some(
				(field) => line[field] && !fixed(field),
			)
		)
			issue("Remove posting columns from archive-only rows.");
		const matches = lot
			? [byLot.get(key(lot)) ?? []].flat()
			: (byStreet.get(streetKey(line.street)) ?? []);
		const home = matches.length === 1 ? matches[0] : undefined;
		if (!home && (lot || line.street)) {
			const missing =
				matches.length > 1
					? "Several homes share this address."
					: "No home at this address.";
			if (category === "invoice" || category === "credit") issue(missing);
			else outcome.notes.push(missing);
		}
		const resident = prior.find(
			(r) =>
				r.category === "owner" &&
				person &&
				r.person === person &&
				r.propertyId === home?.id,
		);
		const titles = (home && holders.get(home.id)) ?? [];
		const payer = line.payer
			? titles.find((r) => key(r.name) === key(line.payer))
			: undefined;
		let owes = resident?.personId ?? payer?.person ?? null;
		if (category === "invoice" || category === "credit") {
			if (person && !resident && home)
				issue("Match an imported lot and owner ID first.");
			else if (!owes && home) {
				const sorted = [...titles].sort(
					(x, y) =>
						(listed.get(`${home.id}/${x.person}`) ?? listed.size) -
						(listed.get(`${home.id}/${y.person}`) ?? listed.size),
				);
				const chosen =
					titles.find((r) => r.primary) ??
					(titles.length === 1 || plan.several === "first"
						? sorted[0]
						: undefined);
				if (!titles.length)
					issue("This home has no owner on record. Add one first.");
				else if (!chosen)
					issue(
						"This home has several owners. Set its billing contact or bill the first owner.",
					);
				else {
					owes = chosen.person;
					if (line.payer)
						outcome.notes.push(
							`The source names ${line.payer}, who is not an owner on record`,
						);
				}
			}
		}
		const name = titles.find((r) => r.person === owes)?.name;
		const record: Row = {
			runId: "",
			row: number,
			category,
			day: day ?? cutover,
			external: id,
			label: text,
			details:
				details ||
				(category === "payment" && line.payer ? `Paid by ${line.payer}` : ""),
			cents: sound ? cents : null,
			person: person || null,
			lot: home?.lotId ?? (lot || null),
			propertyId: home?.id,
			personId: owes,
		};
		if (attachment) {
			const wanted = basename(attachment);
			let found = attachments.filter(
				(r) => r.digest === wanted || key(r.name) === wanted,
			);
			// The same name in another upload belongs to that upload.
			if (found.length > 1)
				found = found.filter((r) => key(r.label) === key(origin.label));
			const [file] = found;
			if (found.length > 1)
				issue(`Several supporting files are named ${wanted}.`);
			else if (!file)
				issue(`Add the supporting file ${wanted} under "${origin.label}".`);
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
				outcome.notes.push(`With ${file.name}`);
			}
		}
		const charge = line.charge
			? (choose("charge", line.charge) as Charge | null)
			: "assessment";
		const share = (field: "late" | "legal") =>
			exception && !("skip" in exception)
				? (exception[field] ?? 0)
				: line[field]
					? Number(readCents(line[field]).value ?? -1n)
					: 0;
		const late = share("late"),
			legal = share("legal");
		const split = category === "invoice" && (late !== 0 || legal !== 0);
		if (category === "invoice" && !charge)
			issue(`Choose a charge type for "${line.charge}".`);
		if (split && (late < 0 || legal < 0 || late + legal > cents))
			issue("Late fees and legal cost must fit within the amount.");
		const parts: Part[] = split
			? (
					[
						{ charge: charge ?? "other", cents: cents - late - legal },
						{ charge: "late", cents: late },
						{ charge: "legal", cents: legal },
					] satisfies Part[]
				).filter((p) => p.cents > 0)
			: [{ charge: charge ?? "other", cents }];
		let posting: Posting | undefined;
		if (posts(category)) {
			const invoice = category === "invoice",
				balance = category === "credit";
			const when = opening ? cutover : (day ?? cutover);
			const chosen = chart.find((f) => key(f.code) === key(fund));
			const control = (purpose: string) =>
				accounts.find(
					(r) =>
						r.id ===
						maps.find((m) => m.fundId === chosen?.id && m.purpose === purpose)
							?.accountId,
				);
			const ar = control("receivables"),
				unapplied = control("unapplied");
			const named = (code: string) =>
				code ? accounts.find((r) => key(r.code) === key(code)) : undefined;
			const left = named(line.debit) ?? (invoice ? ar : named(line.offset)),
				right =
					named(line.credit) ?? (balance ? unapplied : named(line.offset));
			const until = due.value ?? (line.due ? null : day);
			if (!periods.some((p) => p.startsOn <= when && p.endsOn >= when))
				general.add(`Open an accounting period that covers ${when}.`);
			if (
				invoice &&
				!(settings.displayName && settings.remittanceAddress && billing)
			)
				general.add(
					"Confirm the association name, remittance address and billing policy first.",
				);
			if (!chosen)
				issue(fund ? `There is no active fund "${fund}".` : "Choose a fund.");
			else if (invoice && !ar)
				general.add(`Map a receivables account for fund ${chosen.code}.`);
			else if (balance && !unapplied)
				general.add(
					`Map an unapplied payments account for fund ${chosen.code}.`,
				);
			else if (!left || !right || left === right)
				issue("Choose active, distinct debit and credit accounts.");
			else {
				if (invoice && ar !== left)
					issue("An open charge debits the receivables account of its fund.");
				if (invoice && right.kind !== (opening ? "equity" : "income"))
					issue(
						`Use ${opening ? "an equity" : "an income"} account as the offset.`,
					);
				if (invoice && (!until || (day && until < day)))
					issue("The due date must be on or after the charge date.");
				if (balance && unapplied !== right)
					issue("A held credit belongs in the unapplied payments account.");
				if (balance && left.kind !== (opening ? "equity" : "asset"))
					issue(
						`Use ${opening ? "an equity" : "an asset"} account as the offset.`,
					);
				if (
					(!invoice && left === ar) ||
					right === ar ||
					(!balance && right === unapplied) ||
					left === unapplied
				)
					issue(
						"Receivables and unapplied credit require individual open balances.",
					);
				if (
					category === "opening" &&
					![left.kind, right.kind].includes("equity")
				)
					issue("Opening balances need an equity offset.");
				// Under full history late fees are their own income.
				const fees = opening ? undefined : control("lateFees")?.id;
				posting = {
					day: when,
					due: until ?? when,
					fundId: chosen.id,
					debit: left.id,
					credit: right.id,
					cents,
					parts: parts.map((part) =>
						invoice && part.charge === "late" && fees
							? { ...part, account: fees }
							: part,
					),
					property: home ? `${home.lotId} · ${home.streetAddress}` : undefined,
				};
				outcome.outcome = invoice
					? `Bills ${formatAmount(cents)} to ${name ?? "the owner"} at ${home?.streetAddress ?? "the home"}, due ${until}${split ? ` · ${parts.map((p) => `${charges[p.charge]} ${formatAmount(p.cents)}`).join(" · ")}` : ""}`
					: balance
						? `Holds ${formatAmount(cents)} credit for ${name ?? "the owner"}`
						: `Posts ${formatAmount(cents)} · Debit ${left.code} ${left.name} · Credit ${right.code} ${right.name}`;
			}
			if (sound) {
				totals.debits = add(totals.debits, cents);
				if (invoice) totals.invoices = add(totals.invoices, cents);
				if (balance) totals.credits = add(totals.credits, cents);
			}
		} else {
			if (category === "payment" && sound)
				totals.archived = add(totals.archived ?? "0", cents);
			outcome.outcome =
				category === "vendor"
					? "Adds a vendor"
					: `Keeps in the archive${sound ? ` · ${formatAmount(cents)}` : ""}`;
		}
		totals.counts[category] = (totals.counts[category] ?? 0) + 1;
		rows.push({ line, row: record, posting });
	}
	blockers.unshift(...general);
	totals.rows = rows.length;
	totals.attachments = checked.size;
	totals.lots = new Set(
		rows.flatMap(({ row }) => (row.propertyId ? [row.propertyId] : [])),
	).size;
	totals.people = new Set(
		rows.flatMap(({ row }) => (row.personId ? [row.personId] : [])),
	).size;
	if (!rows.length && !blockers.length) blockers.push("Every row is left out.");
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
				created.vendors.push(v.id);
				row.vendorId = v.id;
			}
			if (posting) await post({ ...c, allowed: gate }, row, line, posting);
			await tx.insert(archive).values(row);
		}
	}
	return {
		totals,
		rows: outcomes,
		blockers,
		write,
		financial,
		signature: fingerprint({
			rows: rows.map(({ row, line, posting }) => ({ row, line, posting })),
			settings: [settings.displayName, settings.remittanceAddress],
			accounts,
			maps,
			chart,
			periods,
			billing,
		}),
	};
}
