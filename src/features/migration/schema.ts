import { sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	bigint,
	boolean,
	check,
	date,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { offices, user } from "#/db/schema";
import type { Controls, Decision, Layout } from "./input";
import type { Preset } from "./public-model";

const author = () => ({
	actorId: text("actor_id")
		.notNull()
		.references(() => user.id),
	officeId: uuid("office_id").references(() => offices.id),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});
const id = () => uuid("id").primaryKey().defaultRandom();
export const migrationSources = pgTable(
	"migration_source",
	{
		id: id(),
		...author(),
		name: text("name").notNull(),
		label: text("label").notNull(),
		kind: text("kind", { enum: ["csv", "xlsx", "reference"] }).notNull(),
		digest: text("digest").notNull(),
		bytes: integer("bytes").notNull(),
		storageKey: text("storage_key").notNull().unique(),
	},
	(t) => [
		uniqueIndex("migration_source_identity").on(t.digest, t.kind),
		index("migration_source_actor").on(t.actorId),
		check("source_bytes", sql`${t.bytes}>0`),
	],
);
export const rosterPreviews = pgTable(
	"roster_preview",
	{
		id: id(),
		...author(),
		sourceId: uuid("source_id")
			.notNull()
			.references(() => migrationSources.id),
		layout: jsonb("layout").$type<Layout>().notNull(),
		fingerprint: text("fingerprint").notNull(),
		revision: integer("revision").notNull().default(1),
		controls: jsonb("controls").$type<Controls>(),
		snapshot: text("snapshot"),
		confirmedBy: text("confirmed_by").references(() => user.id),
		confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
	},
	(t) => [
		uniqueIndex("roster_layout").on(t.sourceId, t.fingerprint),
		index("roster_operator").on(t.actorId),
		index("roster_confirmation").on(t.confirmedBy),
	],
);
export const rosterDecisions = pgTable(
	"roster_decision",
	{
		id: id(),
		...author(),
		previewId: uuid("preview_id")
			.notNull()
			.references(() => rosterPreviews.id),
		revision: integer("revision").notNull(),
		row: integer("row_number").notNull(),
		decision: jsonb("decision").$type<Decision>().notNull(),
	},
	(t) => [
		uniqueIndex("roster_decision_revision").on(t.previewId, t.revision),
		index("roster_decision_actor").on(t.actorId),
	],
);

// A mapping somebody named, to read the next file of the same kind. Columns are
// kept with their headings, so a file whose columns moved still fits.
export const importPresets = pgTable(
	"import_preset",
	{
		id: id(),
		...author(),
		name: text("name").notNull(),
		use: text("use").notNull(),
		preset: jsonb("preset").$type<Preset>().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [uniqueIndex("import_preset_name").on(t.use, sql`lower(${t.name})`)],
);

import {
	invoices,
	journalEntries,
	people,
	properties,
	receipts,
	vendors,
} from "#/db/schema";
import type { Created, OpeningLine, Options, Totals } from "./history-model";
export const migrationRuns = pgTable(
	"migration_run",
	{
		id: id(),
		...author(),
		options: jsonb("options").$type<Options>().notNull(),
		sourceId: uuid("source_id")
			.notNull()
			.references(() => migrationSources.id),
		segment: text("segment").notNull(),
		financial: boolean("financial").notNull(),
		snapshot: text("snapshot").notNull(),
		totals: jsonb("totals").$type<Totals>().notNull(),
		// The records this batch added, so that an undo removes those and no others.
		created: jsonb("created").$type<Created>(),
		undoneAt: timestamp("undone_at", { withTimezone: true }),
		undoneBy: text("undone_by").references(() => user.id),
		undoReason: text("undo_reason"),
	},
	(t) => [
		uniqueIndex("migration_segment")
			.on(t.sourceId, t.segment)
			.where(sql`${t.undoneAt} is null`),
		uniqueIndex("migration_snapshot")
			.on(t.snapshot)
			.where(sql`${t.undoneAt} is null`),
		check(
			"migration_undone",
			sql`num_nonnulls(${t.undoneAt},${t.undoneBy},${t.undoReason}) in (0,3)`,
		),
	],
);
// One row, written when the operator declares that the opening is complete. It
// fixes the strategy and cutover and ends the import of postings.
export const migrationOpening = pgTable(
	"migration_opening",
	{
		singleton: boolean("singleton").primaryKey().default(true),
		...author(),
		strategy: text("strategy", { enum: ["opening", "full"] }).notNull(),
		cutover: date("cutover").notNull(),
		agreement: text("agreement").notNull(),
		controls: jsonb("controls").$type<OpeningLine[]>().notNull(),
	},
	(t) => [check("migration_opening_single", sql`${t.singleton}`)],
);
export const archiveRecords = pgTable(
	"archive_record",
	{
		id: id(),
		runId: uuid("run_id")
			.notNull()
			.references(() => migrationRuns.id),
		row: integer("row").notNull(),
		category: text("category").notNull(),
		external: text("external").notNull(),
		day: date("day").notNull(),
		label: text("label").notNull(),
		details: text("details").notNull(),
		attachmentId: uuid("attachment_id").references(() => migrationSources.id),
		cents: bigint("cents", { mode: "number" }),
		lot: text("lot"),
		person: text("person"),
		propertyId: uuid("property_id").references(() => properties.id),
		personId: uuid("person_id").references(() => people.id),
		vendorId: uuid("vendor_id").references(() => vendors.id),
		entryId: uuid("entry_id").references(() => journalEntries.id),
		invoiceId: uuid("invoice_id").references(() => invoices.id),
		receiptId: uuid("receipt_id").references(() => receipts.id),
		// Rows of one home with the same invoice number or period belong together.
		groupKey: text("group_key"),
		// The amount is what was billed, and imported payments reduce it. The open
		// amount is what the source still showed as owed.
		billed: boolean("billed").notNull().default(false),
		openCents: bigint("open_cents", { mode: "number" }),
		// The payer as the source names them, when no person here matches.
		payerName: text("payer_name"),
		// The imported ledger row that already holds the money of this payment.
		ledgerId: uuid("ledger_id").references(
			(): AnyPgColumn => archiveRecords.id,
		),
		ledgerBasis: text("ledger_basis", { enum: ["named", "matched"] }),
		// What a processor kept from this payment or deposit, once it is posted.
		feeCents: bigint("fee_cents", { mode: "number" }),
		resolvedAt: timestamp("resolved_at", { withTimezone: true }),
		resolvedBy: text("resolved_by").references(() => user.id),
		resolution: text("resolution"),
		// Set when the batch was undone. Only rows that name a posted entry stay.
		undoneAt: timestamp("undone_at", { withTimezone: true }),
	},
	(t) => [
		uniqueIndex("archive_identity")
			.on(t.category, t.external)
			.where(sql`${t.undoneAt} is null`),
		index("archive_person").on(t.person),
		index("archive_run").on(t.runId),
		index("archive_attachment").on(t.attachmentId),
		index("archive_property").on(t.propertyId, t.category),
		index("archive_ledger").on(t.ledgerId),
		index("archive_invoice").on(t.invoiceId),
		index("archive_receipt").on(t.receiptId),
		check(
			"archive_ledger_basis",
			sql`(${t.ledgerId} is null)=(${t.ledgerBasis} is null)`,
		),
		check("archive_fee", sql`${t.feeCents}>=0`),
	],
);
