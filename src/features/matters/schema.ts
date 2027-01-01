import { sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	boolean,
	check,
	date,
	index,
	integer,
	pgTable,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import {
	documentVersions,
	instruments,
	offices,
	parcels,
	people,
	properties,
	user,
	vendors,
} from "#/db/schema";

const id = () => uuid("id").primaryKey().defaultRandom();
const time = (name: string) => timestamp(name, { withTimezone: true });
const author = () => ({
	actorId: text("actor_id")
		.notNull()
		.references(() => user.id),
	actingOfficeId: uuid("acting_office_id").references(() => offices.id),
	createdAt: time("created_at").notNull().defaultNow(),
});
export const matters = pgTable(
	"matter",
	{
		id: id(),
		...author(),
		title: text("title").notNull(),
		kind: text("kind", {
			enum: [
				"lien",
				"foreclosure",
				"collection",
				"title",
				"filing",
				"legal",
				"town",
				"insurance",
				"other",
			],
		}).notNull(),
		status: text("status", { enum: ["open", "waiting", "closed"] })
			.notNull()
			.default("open"),
		sensitivity: text("sensitivity", {
			enum: ["board", "officers", "named"],
		}).notNull(),
		// The office that looks after it. Its successors inherit the matter.
		officeId: uuid("office_id").references(() => offices.id),
		summary: text("summary").notNull(),
		outcome: text("outcome"),
		closingNote: text("closing_note"),
		closedAt: time("closed_at"),
		closedBy: text("closed_by").references(() => user.id),
		revision: integer("revision").notNull().default(1),
	},
	(t) => [
		index("matter_status").on(t.status),
		index("matter_office").on(t.officeId),
		check(
			"matter_closed",
			sql`(${t.status}='closed')=(${t.closedAt} is not null) and num_nonnulls(${t.closedAt},${t.closedBy},${t.outcome}) in (0,3)`,
		),
	],
);
const matter = () =>
	uuid("matter_id")
		.notNull()
		.references(() => matters.id);
export const matterSubjects = pgTable(
	"matter_subject",
	{
		id: id(),
		...author(),
		matterId: matter(),
		property: uuid("property_id").references(() => properties.id),
		person: uuid("person_id").references(() => people.id),
		vendor: uuid("vendor_id").references(() => vendors.id),
		parcel: uuid("parcel_id").references(() => parcels.id),
		instrument: uuid("instrument_id").references(() => instruments.id),
		removedAt: time("removed_at"),
		removedBy: text("removed_by").references(() => user.id),
	},
	(t) => [
		index("matter_subject_matter").on(t.matterId),
		...(["property", "person", "vendor", "parcel", "instrument"] as const).map(
			(key) =>
				uniqueIndex(`matter_subject_${key}`)
					.on(t[key], t.matterId)
					.where(sql`${t.removedAt} is null`),
		),
		check(
			"matter_subject_one",
			sql`num_nonnulls(${t.property},${t.person},${t.vendor},${t.parcel},${t.instrument})=1`,
		),
		check(
			"matter_subject_removed",
			sql`(${t.removedAt} is null)=(${t.removedBy} is null)`,
		),
	],
);
// The log. Nobody can change or remove an entry: a trigger refuses it. A
// mistake is corrected by a new entry that names the old one.
export const matterEntries = pgTable(
	"matter_entry",
	{
		id: id(),
		...author(),
		matterId: matter(),
		kind: text("kind", {
			enum: [
				"note",
				"call",
				"letter",
				"email",
				"filing",
				"hearing",
				"decision",
				"question",
				"answer",
			],
		}).notNull(),
		occurredOn: date("occurred_on").notNull(),
		party: text("party"),
		body: text("body").notNull(),
		refersTo: uuid("refers_to").references((): AnyPgColumn => matterEntries.id),
	},
	(t) => [
		index("matter_entry_matter").on(t.matterId, t.occurredOn),
		index("matter_entry_refers").on(t.refersTo),
		check(
			"matter_entry_answer",
			sql`${t.kind}<>'answer' or ${t.refersTo} is not null`,
		),
	],
);
export const matterFiles = pgTable(
	"matter_file",
	{
		entryId: uuid("entry_id")
			.notNull()
			.references(() => matterEntries.id),
		versionId: uuid("version_id")
			.notNull()
			.references(() => documentVersions.id),
	},
	(t) => [
		primaryKey({ columns: [t.entryId, t.versionId] }),
		index("matter_file_version").on(t.versionId),
	],
);
// People who can open one matter by name, whatever office they hold. The
// account still needs authority beyond a home, so it has a second factor.
export const matterParties = pgTable(
	"matter_party",
	{
		id: id(),
		...author(),
		matterId: matter(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id),
		role: text("role").notNull(),
		write: boolean("may_write").notNull(),
		endsOn: date("ends_on"),
		revokedAt: time("revoked_at"),
		revokedBy: text("revoked_by").references(() => user.id),
	},
	(t) => [
		uniqueIndex("matter_party_once")
			.on(t.matterId, t.userId)
			.where(sql`${t.revokedAt} is null`),
		index("matter_party_user").on(t.userId),
		check(
			"matter_party_revoked",
			sql`(${t.revokedAt} is null)=(${t.revokedBy} is null)`,
		),
	],
);
