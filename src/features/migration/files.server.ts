import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { fileDelivery } from "@formless63/file-delivery";
import { column, findHeader } from "@formless63/messy-table";
import { parse } from "csv-parse/sync";
import { and, eq, sql } from "drizzle-orm";
import { unzipSync, zipSync } from "fflate";
import type { db } from "#/db";
import { association, migrationSources as sources } from "#/db/schema";
import {
	type AuditWriter,
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { boundedBody } from "#/integrations/import-export/csv.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { PublicError } from "#/lib/public-error";
import { type Actor, can, under } from "../access/access-sql.server";
import { normalize } from "../properties/address";
import { type From, intake, maxColumns, maxRows, maxSource } from "./input";

export type Database = typeof db;
export class MigrationError extends PublicError {}
export function check(
	condition: unknown,
	message = "Check access and refresh the source.",
): asserts condition {
	if (!condition) throw new MigrationError(message);
}
export const access = (actor: Actor) =>
	sql<boolean>`(${can(actor, "migration.manage")} and ${can(actor, "properties.view")})`;
const acting = (actor: Actor) => under(actor, "migration.manage").officeId;
export const author = (actor: Actor) => ({
	actorId: actor.userId,
	officeId: acting(actor) ?? null,
});
export const hash = (value: Buffer | string) =>
	createHash("sha256").update(value).digest("hex");
export function audit(
	tx: AuditWriter,
	actor: Actor,
	subject: string,
	id: string,
	action: string,
	metadata: Record<string, number> = {},
) {
	return appendAuditEvent(tx, {
		actor: createAuditActor("user", actor.userId),
		subject: createAuditSubject(subject, id),
		action: `migration.${action}`,
		metadata: { officeId: acting(actor) ?? null, ...metadata },
	});
}
export function sourceStore(root?: string) {
	const files = createPrivateFiles(["migration"], root);
	async function stage(database: Database, a: Actor, request: Request) {
		const allowed = access(a);
		const [grant] = await database
			.select({ id: association.singleton })
			.from(association)
			.where(allowed);
		check(grant && request.body);
		const get = (key: string) =>
			decodeURIComponent(request.headers.get(`X-${key}`) ?? "");
		const { label, kind } = intake.parse({
			label: get("Label"),
			kind: get("Kind"),
		});
		const name = get("File-Name").trim();
		check(
			name &&
				name.length <= 240 &&
				!/[\\/\p{Cc}]/u.test(name) &&
				Number(request.headers.get("Content-Length")) <= maxSource,
		);
		const input = Readable.fromWeb(
			request.body as Parameters<typeof Readable.fromWeb>[0],
		);
		const {
			bytes,
			byteCount,
			hash: digest,
		} = await boundedBody(input, maxSource, request.signal);
		check(byteCount);
		if (kind !== "reference") await grids(kind, bytes);
		const storageKey = files.createKey("migration");
		await files.putObject(storageKey, bytes, { signal: request.signal });
		let committed = false;
		try {
			const { body } = await files.getObject(storageKey);
			check(
				(await boundedBody(body, maxSource, request.signal)).hash === digest,
			);
			return await database.transaction(async (tx) => {
				const [current] = await tx
					.select({ id: association.singleton })
					.from(association)
					.where(allowed)
					.for("share");
				check(current);
				const [saved] = await tx
					.insert(sources)
					.values({
						...author(a),
						storageKey,
						name,
						label,
						kind,
						digest,
						bytes: byteCount,
					})
					.onConflictDoNothing()
					.returning({ id: sources.id });
				if (saved) {
					await audit(tx, a, "migration_source", saved.id, "stage");
					committed = true;
					return saved.id;
				}
				const [existing] = await tx
					.select({ id: sources.id })
					.from(sources)
					.where(
						and(allowed, eq(sources.digest, digest), eq(sources.kind, kind)),
					);
				check(existing);
				return existing.id;
			});
		} finally {
			if (!committed) await files.deleteObject(storageKey);
		}
	}
	async function read(
		database: Pick<Database, "select">,
		a: Actor,
		id: string,
	) {
		const find = () =>
			database
				.select()
				.from(sources)
				.where(and(access(a), eq(sources.id, id)));
		const [source] = await find();
		check(source);
		const { body } = await files.getObject(source.storageKey);
		const data = await boundedBody(body, maxSource, AbortSignal.timeout(30000));
		check(
			data.hash === source.digest &&
				data.byteCount === source.bytes &&
				(await find())[0]?.storageKey === source.storageKey,
		);
		return { source, bytes: data.bytes };
	}
	async function download(database: Database, a: Actor, id: string) {
		const { source, bytes } = await read(database, a, id);
		const delivery = fileDelivery({
			contentType: "application/octet-stream",
			filename: source.name,
			download: true,
			inlineTypes: [],
		});
		return new Response(new Uint8Array(bytes), {
			headers: { ...delivery.headers, "Cache-Control": "private, no-store" },
		});
	}
	return { stage, read, download };
}
export const store = sourceStore();

const invalid = "Check the format and size of the selected table.";
const tooWide = `The table has more than ${maxColumns} columns. Delete columns you do not need and add the file again.`;
const tooLong = `The table has more than ${maxRows.toLocaleString("en-US")} rows. Split it into smaller files.`;
const clean = (v: unknown) =>
	v == null ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
function validate(data: string[][]) {
	check(data.length > 0, "The table is empty.");
	check(data.length <= maxRows, tooLong);
	for (const row of data) {
		check(row.length <= maxColumns, tooWide);
		check(
			row.every((c) => !c.includes("\0")),
			invalid,
		);
		check(
			row.every((c) => c.length <= 4096),
			"A cell has more than 4,096 characters.",
		);
	}
	return data;
}
export async function grids(kind: "csv" | "xlsx" | "reference", bytes: Buffer) {
	if (kind === "reference") return [];
	check(
		bytes.length <= 4 * 1024 * 1024,
		"A CSV or XLSX file can have up to 4 MiB.",
	);
	if (kind === "csv") {
		const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		let count = 0;
		const data = parse(text, {
			bom: true,
			relax_column_count: true,
			max_record_size: 262144,
			on_record: (record: string[]) => {
				check(++count <= maxRows, tooLong);
				check(record.length <= maxColumns, tooWide);
				return record;
			},
		}) as string[][];
		return [{ sheet: "CSV", data: validate(data) }];
	}
	let expanded = 0,
		parts = 0,
		cells = 0;
	const archive = unzipSync(bytes, {
		filter: (part) => {
			expanded += Math.max(part.originalSize, part.size);
			check(
				expanded <= maxSource &&
					++parts <= 384 &&
					!part.name.split("/").includes("..") &&
					!part.name.startsWith("/"),
				invalid,
			);
			return true;
		},
	});
	// Reject sparse row and column references before the workbook reader builds
	// its rectangular grid. Re-pack only checked bytes for the second parser.
	for (const [name, content] of Object.entries(archive)) {
		if (!name.endsWith(".xml")) continue;
		const xml = new TextDecoder("utf-8", { fatal: true }).decode(content);
		check(!/<!DOCTYPE/i.test(xml), invalid);
		if (!/<(?:\w+:)?worksheet\b/.test(xml)) continue;
		for (const match of xml.matchAll(/\s(?:r|ref)\s*=\s*["']([^"']+)["']/g)) {
			for (const ref of match[1].split(":")) {
				const address = /^([A-Z]{0,3})([0-9]{1,7})$/.exec(ref);
				check(address, invalid);
				check(Number(address[2]) <= maxRows, tooLong);
				check(
					[...address[1]].reduce((v, c) => 26 * v + c.charCodeAt(0) - 64, 0) <=
						maxColumns,
					tooWide,
				);
			}
		}
		cells += xml.match(/<(?:\w+:)?c\b/g)?.length ?? 0;
		check(
			cells <= 200000,
			"The workbook has more than 200,000 cells. Delete columns you do not need, or save the table as CSV.",
		);
	}
	const { default: readWorkbook } = await import("read-excel-file/node");
	const sheets = await readWorkbook(
		Buffer.from(zipSync(archive, { level: 0 })),
		{ worker: false, trim: false, parseNumber: (value) => value },
	);
	check(sheets.length > 0 && sheets.length <= 32, invalid);
	return sheets.map(({ data, sheet }) => ({
		sheet,
		data: data.length ? validate(data.map((r) => r.map(clean))) : [],
	}));
}

// Headings are matched left to right, each to the first field that lists it, so
// the exact names of a field come before the words it shares with another.
type Guess = Record<string, (string | RegExp)[]>;
const street = [
	"Street address",
	"Property address",
	"Address",
	"Address 1",
	"Address line 1",
	"Street",
	"Street 1",
	"Home address",
	"Site address",
	"Service address",
	"Property street address",
	"Property street",
	"House address",
	"Physical address",
	"Full address",
	"Location",
];
const household = ["Household", "Household title", "Household name", "Home"];
const lot = [
	"Lot",
	"Lot ID",
	"Property ID",
	"Property",
	"Parcel",
	"Unit",
	/^(?:lot|unit|parcel)(?: ?#| no\.?| number)$/,
];
const person = ["Person ID", "Owner ID", "Member ID", "Resident ID", "Person"];
const email = [
	"Email",
	"Email address",
	"E-mail",
	"E-mail address",
	"Primary email",
	"Email 1",
];
const parcel = [
	"Parcel number",
	"Parcel ID",
	"Parcel",
	"Parcel no",
	"Tax map number",
	"Tax map",
	"Tax ID",
	"APN",
	"PIN",
	"Map number",
];
const place = [
	...street,
	"Property location",
	"Location",
	"Situs address",
	"Parcel address",
];
const mapLot = ["Lot", "Lot number", "Subdivision lot"];
const instrument = [
	"Instrument",
	"Instrument number",
	"Instrument no",
	"Document number",
	"Document no",
	"Reception number",
	"Recording number",
	"CFN",
	"Instrument ID",
];
const book = ["Book and page", "Book/page", "Book page", "Liber and page"];
const recorded = [
	"Recording date",
	"Recorded",
	"Recorded date",
	"Date recorded",
	"Record date",
	"Recorded on",
];
const memo = ["Notes", "Comments", "Remarks", "Conditions", "Condition"];
const guesses: Record<
	| "roster"
	| "records"
	| "accounts"
	| "parcels"
	| "transfers"
	| "instruments"
	| "filings",
	Guess
> = {
	parcels: {
		parcel,
		street: place,
		lot: mapLot,
		taxOwner: [
			"Owner",
			"Owner name",
			"Owner of record",
			"Owner 1",
			"Primary owner",
			"Taxpayer",
			"Assessed owner",
		],
		taxOwner2: [
			"Second owner",
			"Owner 2",
			"Additional owner",
			"Secondary owner",
			"Co-owner",
		],
		taxMailing: [
			"Mailing address",
			"Tax bill address",
			"Tax mailing address",
			"Owner address",
			"Owner mailing address",
			"Bill to",
		],
		class: ["Property class", "Class", "Use code", "Class description"],
		assessed: [
			"Assessed value",
			"Total assessed value",
			"Assessment",
			"Total assessment",
			"Assessed total",
			"Total assessed",
		],
		year: ["Roll year", "Year", "Assessment year", "Tax year"],
	},
	transfers: {
		parcel,
		street: place,
		lot: mapLot,
		recorded,
		// The day on a deed is not the day it was recorded.
		deedDate: ["Deed date", "Date of deed", "Deed dated", "Instrument date"],
		closed: ["Closing date", "Sale date", "Date of sale", "Transfer date"],
		contract: ["Contract date", "Date of contract"],
		instrument,
		book,
		grantor: ["Grantor", "Seller", "Seller name", "Grantors", "From"],
		grantor2: ["Grantor 2", "Seller 2", "Second seller"],
		grantee: ["Grantee", "Buyer", "Buyer name", "Grantees", "To"],
		grantee2: ["Grantee 2", "Buyer 2", "Second buyer"],
		price: ["Sale price", "Price", "Consideration", "Full sale price"],
		transferKind: [
			"Kind of transfer",
			"Transfer type",
			"Sale type",
			"Deed type",
			"Document type",
			"Instrument type",
			"Doc type",
		],
		ordinary: ["Arms length", "Arm's length", "Ordinary sale", "Valid sale"],
		newHome: ["New construction", "New home"],
		buyerMailing: ["Buyer address", "Buyer mailing address", "Grantee address"],
		memo,
	},
	instruments: {
		documentKind: ["Document type", "Type", "Instrument type", "Doc type"],
		recorded: [...recorded, "Date", "Filed"],
		instrument,
		book,
		grantor: ["Grantor", "From", "First party", "Party 1"],
		grantee: ["Grantee", "To", "Second party", "Party 2"],
		subject: ["Subject", "Title", "Description"],
		parcel,
		street: place,
		lot: mapLot,
		related: [
			"Related instrument",
			"Refers to",
			"Reference",
			"Related document",
			"Related instruments",
			"Cross reference",
		],
		file: ["File", "File name", "Image"],
	},
	filings: {
		filed: ["Filing date", "Filed", "Date filed", "Date", "File date"],
		filingKind: ["Filing type", "Type", "Document type", "Filing", "Action"],
		number: ["Filing number", "Number", "File number", "Document number"],
		address: [
			"Address for legal papers",
			"Service address",
			"Address for service",
			"Process address",
			"Address",
		],
		memo,
	},
	roster: {
		lot,
		street,
		name: [
			"Owner",
			"Name",
			"Full name",
			"Owner name",
			"Owner full name",
			"Owner 1",
			"Owners",
			"Owner(s)",
			"Homeowner",
			"Homeowner name",
			"Member",
			"Member name",
			"Resident name",
			"Contact name",
		],
		first: ["First name", "First", "Given name", "Owner first name"],
		last: ["Last name", "Last", "Surname", "Family name", "Owner last name"],
		email,
		person,
		source: ["ID", "Source ID", "Row ID"],
		phone: [
			"Phone",
			"Telephone",
			"Phone number",
			"Phone 1",
			"Primary phone",
			"Home phone",
			"Telephone number",
			"Mobile",
			"Mobile number",
			"Cell number",
			"Cell",
			"Mobile phone",
			"Cell phone",
		],
		mailing: [
			"Mailing address",
			"Billing address",
			"Mail to",
			"Owner address",
			"Owner mailing address",
			"Postal address",
			"Correspondence address",
		],
		starts: [
			"Effective date",
			"Ownership start",
			"Owner since",
			"Member since",
			"Start date",
			"Closing date",
			"Purchase date",
			"Move-in date",
			"Ownership start date",
			"Date acquired",
			"Acquired on",
			"Start",
			"From",
		],
		ends: [
			"End date",
			"Ownership end",
			"Ownership end date",
			"Owner until",
			"Date sold",
			"Sold on",
			"Sold",
			"Sale date",
			"Move-out date",
			"End",
			"Until",
			"To",
		],
		kind: ["Party type", "Owner type", "Entity type"],
		relation: [
			"Relationship",
			"Role",
			"Occupancy",
			"Resident type",
			"Member type",
			"Household role",
		],
		preference: [
			"Contact preference",
			"Preferred method",
			"Delivery method",
			"Preferred contact",
			"Preferred contact method",
			"Preferred communication",
			"Communication preference",
			"Contact method",
		],
		amount: ["Balance", "Amount", "Total"],
		household,
	},
	records: {
		category: ["Category", "Record type"],
		due: ["Due", "Due date", "Due on", "Payment due"],
		date: [
			"Date",
			"Invoice date",
			"Issue date",
			"Issued on",
			"Payment date",
			"Paid on",
			"Date paid",
			"Transaction date",
			"Timestamp",
		],
		cents: ["Cents"],
		id: [
			"ID",
			"Record ID",
			"#",
			"Identifier",
			/^(?:invoice|receipt|transaction|payment|reference)(?: ?#| id| no\.?| number)?$/,
		],
		amount: [
			"Open balance",
			"Balance due",
			"Amount owed",
			"Amount due",
			"Owed",
			"Outstanding",
			"Balance",
			"Amount",
			"Amount paid",
			"Total",
		],
		label: [
			"Label",
			"Description",
			"Due type",
			"Charge",
			"Item",
			"Memo",
			"Subject",
		],
		details: ["Details", "Notes", "Comments"],
		lot,
		street,
		payer: ["Payer", "Payer name", "Paid by", "Owner", "Name", "Member"],
		person,
		charge: ["Charge type"],
		late: ["Late fees", "Late fee"],
		belongs: ["Belongs to invoice", "For invoice", "Late fee for invoice"],
		legal: ["Legal cost", "Legal fees"],
		fund: ["Fund", "Fund code"],
		fee: [
			"Processing fee",
			"Processing fees",
			"Processor fee",
			"Transaction fee",
		],
		deposit: ["Ledger row ID", "Deposit ID", "Payout ID"],
		debit: ["Debit"],
		credit: ["Credit"],
		offset: ["Offset", "Offset account"],
		attachment: ["Attachment", "File", "File name", "Attachments"],
		household,
	},
	accounts: {
		code: [
			"Code",
			"Account code",
			"Account number",
			"Account no",
			"Account #",
			"Number",
			"GL code",
		],
		name: ["Account name", "Name", "Account", "Full name"],
		kind: ["Account type", "Type", "Category", "Classification"],
		parent: ["Parent account", "Parent", "Parent account name"],
	},
};
// "Owner_Name", "OWNER-NAME" and "Owner name:" are one heading.
const plainHeading = (text: string) =>
	normalize(text.replace(/[_:*.\-\u2010-\u2015]+/g, " "));
export function suggested(data: string[][], use: keyof typeof guesses) {
	const table = findHeader(
		data.slice(0, 50).map((row) => row.map(plainHeading)),
		Object.fromEntries(
			Object.entries(guesses[use]).map(([key, names]) => [
				key,
				column(
					names.map((name) =>
						typeof name === "string" ? plainHeading(name) : name,
					),
				),
			]),
		),
		{ scanRows: 50, minColumns: 1 },
	);
	const { first, last, household, ...found } = Object.fromEntries(
		table?.positions ?? [],
	) as Record<string, number>;
	const mapping: Record<string, From> = found;
	if (mapping.name === undefined && last !== undefined)
		mapping.name = {
			parts: [first, last].flatMap((column) =>
				column === undefined ? [] : [{ column }],
			),
			join: " ",
		};
	if (mapping.street === undefined && household !== undefined)
		mapping.street = household;
	return { header: table?.row ?? 0, mapping };
}
// Values to the right of the last heading usually mean that every heading is
// one column off, so the operator must see it before trusting the columns.
// Counted for each row that may be the header.
export function overflow(data: string[][]) {
	const ends = data.map((row) =>
		row.reduce((last, cell, i) => (cell.trim() ? i : last), -1),
	);
	return ends
		.slice(0, 50)
		.map((end, header) => ends.slice(header + 1).filter((e) => e > end).length);
}
export const widest = (data: string[][]) =>
	data.reduce((width, row) => Math.max(width, row.length), 0);
