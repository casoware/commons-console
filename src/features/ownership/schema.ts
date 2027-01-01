import { sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	bigint,
	boolean,
	check,
	date,
	index,
	integer,
	pgTable,
	primaryKey,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import {
	documents,
	migrationRuns,
	migrationSources,
	offices,
	properties,
	propertyRelationships,
	user,
} from "#/db/schema";

const id = () => uuid("id").primaryKey().defaultRandom();
const author = () => ({
	actorId: text("actor_id")
		.notNull()
		.references(() => user.id),
	officeId: uuid("office_id").references(() => offices.id),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});
// The batch that added a record. An undo removes what its batch added.
const run = () => uuid("run_id").references(() => migrationRuns.id);
const origin = () => ({
	runId: run().notNull(),
	sourceId: uuid("source_id")
		.notNull()
		.references(() => migrationSources.id),
	row: integer("row_number").notNull(),
});

// A parcel of the tax map belongs to a home, or it is the association's land.
export const parcels = pgTable(
	"parcel",
	{
		id: id(),
		...author(),
		number: text("number").notNull(),
		key: text("number_key").notNull().unique(),
		propertyId: uuid("property_id").references(() => properties.id),
		common: boolean("common").notNull().default(false),
		// The lot on the recorded map. The lot ID of a home may be another number.
		lot: text("lot"),
		label: text("label"),
		runId: run(),
	},
	(t) => [
		index("parcel_property").on(t.propertyId),
		index("parcel_run").on(t.runId),
		check("parcel_owner", sql`${t.common}=(${t.propertyId} is null)`),
	],
);
// What each roll said. A later file that corrects a year adds a record, and the
// newest one counts.
export const assessments = pgTable(
	"parcel_assessment",
	{
		id: id(),
		...author(),
		...origin(),
		parcelId: uuid("parcel_id")
			.notNull()
			.references(() => parcels.id),
		year: integer("roll_year").notNull(),
		owners: text("owners").array().notNull(),
		mailing: text("mailing_address"),
		class: text("class"),
		cents: bigint("cents", { mode: "number" }),
	},
	(t) => [
		uniqueIndex("assessment_row").on(t.runId, t.row),
		index("assessment_parcel").on(t.parcelId, t.year),
		index("assessment_source").on(t.sourceId),
		check("assessment_year", sql`${t.year} between 1800 and 2200`),
	],
);

// One conveyance of one home. What is known about it is in its sources.
export const titleTransfers = pgTable(
	"title_transfer",
	{
		id: id(),
		...author(),
		runId: run().notNull(),
		propertyId: uuid("property_id")
			.notNull()
			.references(() => properties.id),
		// Set by a person after the import. It outranks the sources.
		kind: text("kind", {
			enum: ["sale", "trust", "family", "correction", "other", "none"],
		}),
		// Its place among the deeds of one day, set by a person.
		position: integer("position"),
		revision: integer("revision").notNull().default(1),
	},
	(t) => [
		index("title_transfer_property").on(t.propertyId),
		index("title_transfer_run").on(t.runId),
	],
);
export const titleSources = pgTable(
	"title_transfer_source",
	{
		id: id(),
		...author(),
		...origin(),
		transferId: uuid("transfer_id")
			.notNull()
			.references(() => titleTransfers.id),
		basis: text("basis", { enum: ["index", "sales"] }).notNull(),
		recordedOn: date("recorded_on"),
		deedOn: date("deed_on"),
		closedOn: date("closed_on"),
		contractOn: date("contract_on"),
		cents: bigint("cents", { mode: "number" }),
		instrument: text("instrument"),
		book: text("book_page"),
		grantors: text("grantors").array().notNull(),
		grantees: text("grantees").array().notNull(),
		mailing: text("mailing_address"),
		kind: text("kind", {
			enum: ["sale", "trust", "family", "correction", "other", "none"],
		}).notNull(),
		// The file gives the kind. Otherwise it is a guess, and a guess never
		// replaces what another file states.
		stated: boolean("stated").notNull().default(false),
		// The operator chose the kind, rather than the suggestion.
		chosen: boolean("chosen").notNull().default(false),
		newHome: boolean("new_home").notNull().default(false),
		memo: text("memo"),
	},
	(t) => [
		uniqueIndex("title_source_row").on(t.runId, t.row),
		index("title_source_transfer").on(t.transferId),
		index("title_source_file").on(t.sourceId),
		check(
			"title_source_dated",
			sql`num_nonnulls(${t.recordedOn},${t.deedOn},${t.closedOn})>0`,
		),
	],
);
// What a person said about two names in the records: one person or two. Without
// a home it is another name of an organization, and holds for every home.
export const ownershipNames = pgTable(
	"ownership_name",
	{
		id: id(),
		...author(),
		propertyId: uuid("property_id").references(() => properties.id),
		name: text("name").notNull(),
		other: text("other").notNull(),
		// Both spellings in one form, in alphabetical order.
		key: text("name_key").notNull(),
		same: boolean("same").notNull(),
		runId: run(),
	},
	(t) => [
		unique("ownership_name_once").on(t.propertyId, t.key).nullsNotDistinct(),
		index("ownership_name_run").on(t.runId),
		check(
			"ownership_name_alias",
			sql`${t.same} or ${t.propertyId} is not null`,
		),
	],
);
// What was decided about the roster after a transfer, in one batch. The links
// name the relationships it started or ended and the deed behind each.
export const titleDecisions = pgTable(
	"title_decision",
	{
		id: id(),
		...author(),
		runId: run().notNull(),
		propertyId: uuid("property_id")
			.notNull()
			.references(() => properties.id),
		transferId: uuid("transfer_id")
			.notNull()
			.references(() => titleTransfers.id),
		// history: only former owners or earlier dates were filled in, so the
		// question who owns the home now is still open.
		action: text("action", { enum: ["applied", "kept", "history"] }).notNull(),
		reason: text("reason"),
	},
	(t) => [
		index("title_decision_transfer").on(t.transferId),
		index("title_decision_property").on(t.propertyId),
		index("title_decision_run").on(t.runId),
		check(
			"title_decision_reason",
			sql`${t.action}<>'kept' or ${t.reason} is not null`,
		),
	],
);
export const titleDecisionLinks = pgTable(
	"title_decision_link",
	{
		decisionId: uuid("decision_id")
			.notNull()
			.references(() => titleDecisions.id),
		relationshipId: uuid("relationship_id")
			.notNull()
			.references(() => propertyRelationships.id),
		transferId: uuid("transfer_id")
			.notNull()
			.references(() => titleTransfers.id),
		change: text("change", { enum: ["starts", "ends", "corrected"] }).notNull(),
	},
	(t) => [
		uniqueIndex("title_decision_link_once").on(
			t.decisionId,
			t.relationshipId,
			t.change,
		),
		index("title_decision_link_relationship").on(t.relationshipId),
		index("title_decision_link_transfer").on(t.transferId),
	],
);

// The register of recorded documents about the association and its homes.
export const instruments = pgTable(
	"recorded_instrument",
	{
		id: id(),
		...author(),
		kind: text("kind", {
			enum: [
				"declaration",
				"bylaws",
				"amendment",
				"covenant",
				"map",
				"easement",
				"deed",
				"lien",
				"satisfaction",
				"notice",
				"other",
			],
		}).notNull(),
		title: text("title").notNull(),
		recordedOn: date("recorded_on").notNull(),
		instrument: text("instrument"),
		instrumentKey: text("instrument_key").unique(),
		book: text("book_page"),
		bookKey: text("book_key"),
		grantors: text("grantors").array().notNull(),
		grantees: text("grantees").array().notNull(),
		propertyId: uuid("property_id").references(() => properties.id),
		parcelId: uuid("parcel_id").references(() => parcels.id),
		// Empty since a document can refer to several others. See instrumentLinks.
		relatedId: uuid("related_id").references((): AnyPgColumn => instruments.id),
		// The library document that is the image of this one. Its own readers
		// decide who can open it.
		documentId: uuid("document_id").references(() => documents.id),
		revision: integer("revision").notNull().default(1),
		runId: run(),
	},
	(t) => [
		index("instrument_property").on(t.propertyId),
		index("instrument_parcel").on(t.parcelId),
		index("instrument_related").on(t.relatedId),
		index("instrument_document").on(t.documentId),
		index("instrument_run").on(t.runId),
		index("instrument_book").on(t.bookKey),
	],
);

// A satisfaction names its lien, and an amendment the declaration and the
// amendments before it.
export const instrumentLinks = pgTable(
	"recorded_instrument_link",
	{
		instrumentId: uuid("instrument_id")
			.notNull()
			.references(() => instruments.id),
		refersTo: uuid("refers_to_id")
			.notNull()
			.references(() => instruments.id),
		runId: run(),
	},
	(t) => [
		primaryKey({ columns: [t.instrumentId, t.refersTo] }),
		index("instrument_link_target").on(t.refersTo),
		index("instrument_link_run").on(t.runId),
		check("instrument_link_other", sql`${t.instrumentId}<>${t.refersTo}`),
	],
);

// What the state has on file for the association.
export const entityRecord = pgTable(
	"entity_record",
	{
		singleton: boolean("singleton").primaryKey().default(true),
		...author(),
		legalName: text("legal_name").notNull(),
		filingNumber: text("filing_number"),
		formedOn: date("formed_on"),
		serviceAddress: text("service_address"),
		// When somebody last checked the address for legal papers with the state.
		confirmedOn: date("confirmed_on"),
		confirmedBy: text("confirmed_by").references(() => user.id),
		revision: integer("revision").notNull().default(1),
	},
	(t) => [check("entity_record_single", sql`${t.singleton}`)],
);
export const entityFilings = pgTable(
	"entity_filing",
	{
		id: id(),
		...author(),
		filedOn: date("filed_on").notNull(),
		kind: text("kind").notNull(),
		number: text("number"),
		address: text("service_address"),
		memo: text("memo"),
		documentId: uuid("document_id").references(() => documents.id),
		runId: run(),
	},
	(t) => [
		index("entity_filing_day").on(t.filedOn),
		index("entity_filing_run").on(t.runId),
		index("entity_filing_document").on(t.documentId),
	],
);
