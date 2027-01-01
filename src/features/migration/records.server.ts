import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import {
	allocations,
	archiveRecords as archive,
	association,
	bankAccounts,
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
import { shortAddress } from "../properties/address";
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
import { type Paid, type Settlement, settlePayments } from "./payments.server";

type Row = typeof archive.$inferInsert;
type Line = Record<Column, string>;
type Part = {
	charge: Charge;
	cents: number;
	account?: string;
	// What the line of a grouped invoice says.
	text?: string;
};
type Posting = {
	debit: string;
	credit: string;
	fundId: string;
	day: string;
	// The date on the invoice. Opening balances post at the cutover instead.
	issued: string;
	due: string;
	cents: number;
	parts: Part[];
	property?: string;
	// How the entry reads in the registers, when the record ID says little.
	reference?: string;
	installments?: { dueOn: string; cents: number }[];
};
type Item = {
	row: Row;
	line: Line;
	outcome: Outcome;
	posting?: Posting;
	paid?: Paid;
	// The first row of the same invoice, which posts for all of them.
	lead?: Item;
};
const money = ["invoice", "credit", "opening", "bank", "journal", "payment"];
// An entry holds 500 lines, and one of them is the receivable.
const most = 400;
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
		reference: p.reference ?? row.external,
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
			reference: p.reference ?? row.external,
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
			issueDate: p.issued,
			items: p.parts.map((part) => ({
				kind: "other" as const,
				description:
					part.text ??
					[
						part.charge === "assessment"
							? "Imported balance"
							: charges[part.charge],
						p.reference ? "" : row.external,
						row.label,
					]
						.filter(Boolean)
						.join(" · ")
						.slice(0, 160),
				quantity: 1000,
				unitCents: part.cents,
				accountId: part.account ?? p.credit,
			})),
			installments: p.installments ?? [{ dueOn: p.due, cents }],
			totalCents: cents,
			snapshot: {
				association: settings.name,
				remittance: settings.remit,
				policy: {
					...current.settings,
					title: row.billed ? "Imported invoice" : "Imported balance",
				},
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

const numbers = ({ plan }: Context["options"]) =>
	plan.type === "records" && plan.mapping.id !== undefined;
// A payment whose money the imported ledger already holds. It settles the
// charges of its home and moves no cash.
async function settle(c: Context, row: Row, line: Line, s: Settlement) {
	const { tx, a, allowed, created, today } = c;
	const id = randomUUID();
	const payer = await recipient(
		tx,
		allowed,
		row.personId ?? s.bills[0].payerId,
	);
	const reference = (numbers(c.options) ? row.external : row.label).slice(
		0,
		120,
	);
	const dimensions = {
		fundId: s.fundId,
		propertyId: row.propertyId ?? undefined,
	};
	const entry = await postEntry(tx, a, {
		sourceType: "receipt",
		sourceId: id,
		kind: "source",
		currency: "USD",
		accountingDate: s.day,
		paymentDate: row.day,
		importDate: today,
		reference,
		lines: [
			{ ...dimensions, side: "debit", cents: s.cents, accountId: s.debit },
			...s.bills.map((bill) => ({
				...dimensions,
				side: "credit" as const,
				purpose: "receivables" as const,
				payerId: bill.payerId,
				cents: bill.parts.reduce((sum, part) => sum + part.cents, 0),
			})),
		],
	});
	created.entries++;
	await tx.insert(receipts).values({
		...author(a),
		...dimensions,
		id,
		payerId: payer.id,
		payer,
		imported: true,
		kind: "external",
		reference,
		receivedOn: row.day,
		amount: s.cents,
		creditDelta: 0,
		fingerprint: fingerprint(line),
		entryId: entry.id,
		reason: "Imported payment, already in the ledger",
	});
	await tx.insert(allocations).values(
		s.bills.flatMap((bill) =>
			bill.parts.map((part) => ({
				receiptId: id,
				invoiceId: bill.id,
				...part,
			})),
		),
	);
	created.payments = (created.payments ?? 0) + 1;
	row.entryId = entry.id;
	row.receiptId = id;
}

const earliest = (a: string, b: string) => (a < b ? a : b);
// One more row of the same invoice: its lines and its part of what falls due.
function merge(lead: Posting, more: Posting) {
	lead.day = earliest(lead.day, more.day);
	lead.issued = earliest(lead.issued, more.issued);
	lead.cents += more.cents;
	lead.parts.push(...more.parts);
	const due = new Map(lead.installments?.map((i) => [i.dueOn, i.cents]));
	due.set(more.due, (due.get(more.due) ?? 0) + more.cents);
	lead.installments = [...due]
		.map(([dueOn, cents]) => ({ dueOn, cents }))
		.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}
const listing = (items: string[]) =>
	items.length > 10
		? `${items.slice(0, 10).join(", ")} and ${items.length - 10} more`
		: items.join(", ");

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
			Object.values(plan.mapping).every((from) =>
				columnsOf(from).every((i) => i < widest(sheet)),
			),
		"Check the header and selected columns. Record type is required.",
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
		// A record without an ID is known by its row in this file.
		if (plan.type === "records" && plan.mapping.id === undefined)
			line.id = `${options.sourceId.slice(0, 8)}${plan.sheet ? `-${plan.sheet + 1}` : ""}/${i + plan.header + 2}`;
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
	// Without IDs in the file, what a record says stands in for its number.
	const numbered = numbers(options);
	const held = !opening && plan.payments === "ledger";
	const posts = (kind: string) =>
		["invoice", "credit", "opening", "bank", "journal"].includes(kind) ||
		(!opening && kind === "payment" && !held);
	const financial = lines.some(
		(r) =>
			r.category && (posts(r.category) || (held && r.category === "payment")),
	);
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
			since: links.startsOn,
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
	// The money of an owner's payment is never posted against these.
	const closedTo = new Set(
		[
			...(await tx
				.select({ id: bankAccounts.accountId })
				.from(bankAccounts)
				.where(permitted)),
			...maps
				.filter((m) => ["receivables", "unapplied"].includes(m.purpose))
				.map((m) => ({ id: m.accountId })),
		].map((r) => r.id),
	);
	const bundles = new Map<string, Item>();
	const repeated = new Map<string, { sibling: string; count: number }>();
	const checked = new Set<string>(),
		names = new Set(partners.map((r) => key(r.legalName)));
	const rows: Item[] = [];
	const warnings: string[] = [];
	const stale: string[] = [],
		earlier: string[] = [],
		shifted: string[] = [],
		crossed: string[] = [],
		twins: string[] = [];
	// Bank rows often have no ID, so the same row in a second file is known only
	// by what it says.
	const twin = (r: Row) =>
		JSON.stringify([r.day, r.cents, key(r.label), key(r.details ?? "")]);
	const seen = new Set(
		prior.flatMap((r) => (r.category === "bank" ? [twin(r)] : [])),
	);
	if (plan.billed && opening)
		general.add(
			"Amounts as billed need full history. Opening balances take what is still open.",
		);
	if (!opening && !plan.payments && lines.some((r) => r.category === "payment"))
		general.add(
			"Say whether the imported ledger already holds the money of these payments.",
		);
	if (
		held &&
		lines.some((r) => r.category === "payment") &&
		lines.some((r) => ["invoice", "bank"].includes(r.category ?? ""))
	)
		general.add(
			"Apply the ledger and the charges first, then the payments as their own batch.",
		);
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
		const { label, details, lot, person, fund, attachment } = line;
		let { id } = line;
		const named = (home: string) =>
			[numbered && line.id, home, label].filter(Boolean).join(" · ");
		const outcome: Outcome = {
			row: number,
			label: named(line.street || (lot && `Lot ID ${lot}`)),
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
		const moved = category === "bank";
		const into = given(line.inflow) ? readCents(line.inflow).value : 0n,
			out = given(line.outflow) ? readCents(line.outflow).value : 0n;
		const sided = moved && (line.inflow !== "" || line.outflow !== "");
		// Bank rows carry a sign: money in is positive.
		const signed = sided
			? into === null || out === null || into < 0n || (into && out)
				? null
				: into || (out > 0n ? -out : out)
			: line.cents
				? /^-?\d{1,16}$/.test(line.cents)
					? BigInt(line.cents)
					: null
				: readCents(line.amount).value;
		const amount = moved && signed !== null && signed < 0n ? -signed : signed;
		if (money.includes(category) && amount === 0n) {
			leave("The amount is zero");
			continue;
		}
		const dated = readDate(line.date, order),
			due = readDate(line.due, order);
		// Some exports give only one of the two dates of a charge.
		const day = dated.value ?? (line.date ? null : due.value);
		const text = label || (moved && line.payer) || categories[category];
		if (!day)
			issue(line.date ? `Check the date "${line.date}".` : "Add a date.");
		else if (day > cutover) issue("The date is after the cutover.");
		if (!id || id.length > 120 || text.length > 200)
			issue("Check the record ID and description.");
		let ref = JSON.stringify([category, id]);
		// The lines of one invoice often carry no number but the invoice's own.
		const sibling =
			category === "invoice" && line.invoice
				? key(`${line.invoice}/${line.street || lot}`)
				: "";
		const first = repeated.get(ref);
		if (sibling && first?.sibling === sibling) {
			id = `${id}/${++first.count}`;
			ref = JSON.stringify([category, id]);
		} else if (!first) repeated.set(ref, { sibling, count: 1 });
		if (known.has(ref))
			issue("This record ID is already imported or repeated.");
		known.add(ref);
		const cents = Number(amount ?? 0);
		const sound = Number.isSafeInteger(cents) && cents > 0;
		if (
			(money.includes(category) || line.cents || given(line.amount)) &&
			!sound
		)
			issue(
				sided
					? "Give either money in or money out, in dollars and cents."
					: moved
						? "Use an amount in dollars and cents, with a minus sign for money out."
						: "Use a positive amount in dollars and cents.",
			);
		if (category === "vendor") {
			if (names.has(key(label))) issue("Duplicate vendor legal name.");
			names.add(key(label));
		}
		if (
			(category === "opening" && !opening) ||
			((category === "journal" || moved) && opening)
		)
			issue("Opening balances and posted history cannot overlap.");
		else if (category === "opening" && day && day < cutover)
			stale.push(`${text} is from ${day}`);
		const fixed = (field: Column) =>
			typeof plan.mapping[field] === "object" &&
			!columnsOf(plan.mapping[field]).length;
		if (
			!posts(category) &&
			!(held && category === "payment") &&
			(["fund", "debit", "credit", "offset", "bank", "contra"] as const).some(
				(field) => line[field] && !fixed(field),
			)
		)
			issue("Remove posting columns from archive-only rows.");
		const matches = lot
			? [byLot.get(key(lot)) ?? []].flat()
			: (byStreet.get(streetKey(line.street)) ?? []);
		const home = matches.length === 1 ? matches[0] : undefined;
		if (home) outcome.label = named(shortAddress(home.streetAddress));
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
				issue("Match an imported home and owner ID first.");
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
		const holder = titles.find((r) => r.person === owes);
		const name = holder?.name;
		if (category === "invoice" && day && holder?.since && holder.since > day) {
			earlier.push(`row ${number}`);
			outcome.notes.push(
				`This charge is older than the ownership of ${holder.name}, recorded from ${holder.since}`,
			);
		}
		// A date stands for its year, so that one column can hold either.
		const group = ["invoice", "payment"].includes(category)
			? (readDate(line.invoice, order).value?.slice(0, 4) ?? line.invoice)
			: "";
		const owed =
			category === "invoice" && plan.billed && given(line.open)
				? readCents(line.open).value
				: null;
		if (
			category === "invoice" &&
			plan.billed &&
			given(line.open) &&
			(owed === null || owed < 0n || owed > BigInt(cents))
		)
			issue("The open amount must be between zero and the amount billed.");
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
			cents: sound ? (signed !== null && signed < 0n ? -cents : cents) : null,
			groupKey: group || null,
			billed: category === "invoice" && !!plan.billed,
			openCents: owed === null ? null : Number(owed),
			payerName: category === "payment" && !owes ? line.payer || null : null,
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
			// Late fees and legal cost are income of their own on every basis.
			const fee = (part: Part) =>
				part.charge === "late"
					? (named(line.lateAccount) ?? control("lateFees"))
					: part.charge === "legal"
						? named(line.legalAccount)
						: undefined;
			const separate = (part: Part) =>
				invoice && (part.charge === "late" || part.charge === "legal");
			for (const part of parts)
				if (separate(part) && fee(part)?.kind !== "income")
					general.add(
						`Choose the income account for ${charges[part.charge].toLowerCase()}.`,
					);
			const plain = parts.some((part) => !separate(part));
			const register = named(line.bank),
				other = named(line.contra);
			const incoming = signed !== null && signed > 0n;
			const left = moved
					? incoming
						? register
						: other
					: (named(line.debit) ?? (invoice ? ar : named(line.offset))),
				right = moved
					? incoming
						? other
						: register
					: !plain
						? fee(parts[0])
						: (named(line.credit) ??
							(balance ? unapplied : named(line.offset)));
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
			else if (moved && register?.kind !== "asset")
				issue(
					line.bank
						? `Choose the bank account for "${line.bank}".`
						: "Choose the bank account of this row.",
				);
			else if (moved && !other)
				issue(
					line.contra
						? `Choose an account for "${line.contra}".`
						: "This row has no category. Choose an account for blank cells.",
				);
			else if (!left || !right || left === right)
				issue("Choose active, distinct debit and credit accounts.");
			else {
				if (invoice && ar !== left)
					issue("An open charge debits the receivables account of its fund.");
				if (invoice && plain && right.kind !== (opening ? "equity" : "income"))
					issue(
						`Use ${opening ? "an equity" : "an income"} account as the offset.`,
					);
				if (invoice && (!until || (day && until < day)))
					issue("The due date must be on or after the charge date.");
				if (balance && unapplied !== right)
					issue("A held credit belongs in the unapplied payments account.");
				// The ledger may have taken the money as income when it arrived.
				if (
					balance &&
					!(opening ? ["equity"] : ["asset", "income"]).includes(left.kind)
				)
					issue(
						`Use ${opening ? "an equity" : "an asset or income"} account as the offset.`,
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
				posting = {
					day: when,
					issued: record.day,
					due: until ?? when,
					fundId: chosen.id,
					debit: left.id,
					credit: right.id,
					cents,
					parts: parts.map((part) => ({
						...part,
						...(separate(part) ? { account: fee(part)?.id } : {}),
						...(group
							? {
									text: [
										charges[part.charge],
										key(text) !== key(charges[part.charge]) && text,
									]
										.filter(Boolean)
										.join(" · "),
								}
							: {}),
					})),
					installments: [{ dueOn: until ?? when, cents }],
					property: home ? shortAddress(home.streetAddress) : undefined,
					reference:
						moved || !numbered ? text.slice(0, 120) || undefined : undefined,
				};
				outcome.outcome = invoice
					? `Bills ${formatAmount(cents)} to ${name ?? "the owner"} at ${home ? shortAddress(home.streetAddress) : "the home"}, due ${until}${split ? ` · ${parts.map((p) => `${charges[p.charge]} ${formatAmount(p.cents)}`).join(" · ")}` : ""}`
					: balance
						? `Holds ${formatAmount(cents)} credit for ${name ?? "the owner"}`
						: moved
							? `Money ${incoming ? "in" : "out"} ${formatAmount(cents)} · ${register?.code} ${register?.name} · ${other?.code} ${other?.name}`
							: `Posts ${formatAmount(cents)} · Debit ${left.code} ${left.name} · Credit ${right.code} ${right.name}`;
			}
			if (sound) {
				totals.debits = add(totals.debits, cents);
				if (invoice) totals.invoices = add(totals.invoices, cents);
				if (balance) totals.credits = add(totals.credits, cents);
				if (moved) {
					const side = incoming ? "inflow" : "outflow";
					totals[side] = add(totals[side] ?? "0", cents);
				}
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
		const item: Item = { line, row: record, outcome, posting };
		if (moved && seen.has(twin(record))) twins.push(`row ${number}`);
		if (
			moved &&
			posting &&
			closedTo.has(posting.debit) &&
			closedTo.has(posting.credit)
		)
			crossed.push(`row ${number}`);
		rows.push(item);
		if (category === "invoice" && group && home && posting) {
			const name = `${home.id}/${key(group)}`;
			const lead = bundles.get(name);
			if (!lead?.posting) bundles.set(name, item);
			else if (
				lead.row.personId !== owes ||
				lead.posting.fundId !== posting.fundId
			)
				issue(
					`Rows of invoice "${group}" bill different people or funds. Correct them, or do not group.`,
				);
			else if (lead.posting.parts.length + parts.length > most)
				issue(`Invoice "${group}" has too many lines. Split it.`);
			else {
				item.lead = lead;
				item.posting = undefined;
				merge(lead.posting, posting);
				outcome.outcome = `Adds ${formatAmount(cents)} to invoice "${group}" of ${home.streetAddress}`;
			}
		}
		if (held && category === "payment") {
			const account = accounts.find((r) => key(r.code) === key(line.contra));
			if (line.contra && !account)
				issue(`Choose an account for "${line.contra}".`);
			if (account && closedTo.has(account.id))
				issue(
					"The ledger already moved this cash. Choose the account it was posted against, not a bank or receivables account.",
				);
			item.paid = {
				row: record,
				outcome,
				issue,
				day: record.day,
				cents,
				deposit: line.deposit,
				charge: group,
				account: account?.id,
			};
		}
	}
	const yearOf = (day: string) =>
		periods.find((p) => p.startsOn <= day && p.endsOn >= day)?.yearEnd;
	for (const { lead, row, outcome } of rows)
		if (lead?.posting && !opening && lead.posting.day !== row.day) {
			outcome.notes.push(`Posts on ${lead.posting.day} with its invoice`);
			if (yearOf(lead.posting.day) !== yearOf(row.day))
				shifted.push(`row ${row.row}`);
		}
	for (const lead of bundles.values()) {
		const { posting, row, outcome } = lead;
		if (!posting || posting.parts.length < 2) continue;
		outcome.outcome = `Bills ${formatAmount(posting.cents)} as one invoice of ${posting.parts.length} lines for "${row.groupKey}" · ${posting.property}`;
	}
	const paid = rows.flatMap((item) => item.paid ?? []);
	if (paid.length && !blockers.length && !general.size) {
		const result = await settlePayments(tx, gate, paid);
		blockers.push(...result.blockers);
		warnings.push(...result.warnings);
		totals.applied = String(result.applied);
		totals.untied = String(result.untied);
		for (const { settlement } of paid)
			if (
				settlement &&
				!periods.some(
					(p) => p.startsOn <= settlement.day && p.endsOn >= settlement.day,
				)
			)
				general.add(`Open an accounting period that covers ${settlement.day}.`);
	}
	if (stale.length)
		warnings.push(
			`Balances older than the cutover of ${cutover}: ${listing(stale)}. They post at the cutover.`,
		);
	if (shifted.length)
		warnings.push(
			`Grouped into an invoice of another fiscal year: ${listing(shifted)}. The income counts in the year of the invoice.`,
		);
	if (crossed.length)
		warnings.push(
			`Posted straight from one bank account to another: ${listing(crossed)}. If the ledger also lists the other side, choose one transfer account for both rows, or the money moves twice.`,
		);
	if (twins.length)
		warnings.push(
			`Same date, amount and description as a ledger row that is already imported: ${listing(twins)}. Check that this is not the same row again.`,
		);
	if (earlier.length)
		warnings.push(
			`${earlier.length} ${earlier.length === 1 ? "charge is" : "charges are"} older than the ownership of the person billed: ${listing(earlier)}. Decide who owes each one. Applying bills the present owner, who can then see the invoice. Leave a row out if someone else owes it.`,
		);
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
		for (const { line, row, posting, lead, paid } of rows) {
			row.runId = runId;
			if (lead) {
				row.entryId = lead.row.entryId;
				row.invoiceId = lead.row.invoiceId;
			}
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
			if (paid?.settlement)
				await settle({ ...c, allowed: gate }, row, line, paid.settlement);
			await tx.insert(archive).values(row);
		}
	}
	return {
		totals,
		rows: outcomes,
		blockers,
		warnings,
		write,
		financial,
		signature: fingerprint({
			rows: rows.map(({ row, line, posting, paid }) => ({
				row,
				line,
				posting,
				settlement: paid?.settlement,
			})),
			settings: [settings.displayName, settings.remittanceAddress],
			accounts,
			maps,
			chart,
			periods,
			billing,
		}),
	};
}
