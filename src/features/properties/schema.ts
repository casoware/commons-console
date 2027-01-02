import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	date,
	index,
	integer,
	pgTable,
	serial,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { accessGrants, documentVersions, user } from "#/db/schema";
import { contactWays } from "./contact";

const provenance = () => ({
	createdAt: timestamp("created_at", { withTimezone: true })
		.defaultNow()
		.notNull(),
	createdBy: text("created_by")
		.notNull()
		.references(() => user.id),
});

export const properties = pgTable(
	"property",
	{
		id: uuid("id").primaryKey(),
		lotId: text("lot_id").notNull(),
		streetAddress: text("street_address").notNull(),
		mailingAddress: text("mailing_address"),
		section: text("section"),
		status: text("status", { enum: ["active", "inactive"] }).notNull(),
		revision: integer("revision").default(1).notNull(),
		...provenance(),
	},
	(t) => [
		uniqueIndex("property_lot_idx").on(sql`lower(${t.lotId})`),
		check("property_status", sql`${t.status} in ('active','inactive')`),
	],
);

// Legal identity is independent from any sign-in and shared across lots.
export const people = pgTable(
	"person",
	{
		id: uuid("id").primaryKey(),
		name: text("name").notNull(),
		kind: text("kind", { enum: ["individual", "trust", "entity"] }).notNull(),
		email: text("email"),
		phone: text("phone"),
		mailingAddress: text("mailing_address"),
		revision: integer("revision").default(1).notNull(),
		...provenance(),
	},
	(t) => [
		index("person_name_idx").on(t.name, t.id),
		check("person_kind", sql`${t.kind} in ('individual','trust','entity')`),
	],
);

export const propertyRelationships = pgTable(
	"property_relationship",
	{
		id: uuid("id").primaryKey(),
		propertyId: uuid("property_id")
			.notNull()
			.references(() => properties.id),
		personId: uuid("person_id").references(() => people.id),
		representsId: uuid("represents_id").references(() => people.id),
		role: text("role", {
			enum: ["owner", "representative", "tenant", "occupant", "vacancy"],
		}).notNull(),
		residence: text("residence", {
			enum: ["resident", "absentee", "unknown"],
		}).notNull(),
		// Blank only for a past relationship whose beginning nobody recorded. It is
		// never current: every check compares this date with a day.
		startsOn: date("starts_on"),
		// The day a person recorded as the end. Access and the roster follow it.
		endsOn: date("ends_on"),
		// A planned end, such as the last day of a lease. It ends nothing: somebody
		// is asked to record what happened. `remindedAt` is when they last were.
		expectedEnd: date("expected_end"),
		remindedAt: timestamp("reminded_at", { withTimezone: true }),
		...provenance(),
	},
	(t) => [
		index("relationship_property_idx").on(t.propertyId, t.startsOn, t.endsOn),
		index("relationship_person_idx").on(t.personId, t.startsOn, t.endsOn),
		index("relationship_represented_idx").on(t.representsId),
		// The last day is the day the next owner begins, so somebody who bought and
		// sold on one day has the same day twice.
		check(
			"relationship_dates",
			sql`${t.endsOn} is null or ${t.endsOn} > ${t.startsOn} or (${t.role}='owner' and ${t.endsOn} = ${t.startsOn})`,
		),
		check("relationship_expected", sql`${t.expectedEnd} > ${t.startsOn}`),
		check(
			"relationship_start",
			sql`${t.startsOn} is not null or ${t.endsOn} is not null`,
		),
		check(
			"relationship_role",
			sql`${t.role} in ('owner','representative','tenant','occupant','vacancy')
  and (${t.personId} is null) = (${t.role} = 'vacancy')
  and (${t.representsId} is not null) = (${t.role} = 'representative')
  and (${t.representsId} is null or ${t.representsId} <> ${t.personId})`,
		),
		check(
			"relationship_residence",
			sql`${t.residence} = 'unknown' or
  (${t.role}='owner' and ${t.residence} in ('resident','absentee'))`,
		),
	],
);

// Freeze the precise document version used as evidence. A link never grants access.
export const propertyRecords = pgTable(
	"property_record",
	{
		id: uuid("id").primaryKey(),
		propertyId: uuid("property_id")
			.notNull()
			.references(() => properties.id),
		relationshipId: uuid("relationship_id").references(
			() => propertyRelationships.id,
		),
		documentVersionId: uuid("document_version_id").references(
			() => documentVersions.id,
		),
		kind: text("kind", {
			enum: ["evidence", "letter", "phone", "email", "meeting"],
		}).notNull(),
		summary: text("summary").notNull(),
		occurredOn: date("occurred_on").notNull(),
		...provenance(),
	},
	(t) => [
		index("property_record_property_idx").on(t.propertyId, t.occurredOn),
		index("property_record_relationship_idx").on(t.relationshipId),
		index("property_record_document_idx").on(t.documentVersionId),
		check(
			"property_record_kind",
			sql`${t.kind} in ('letter','phone','email','meeting') or
  (${t.kind}='evidence' and ${t.documentVersionId} is not null)`,
		),
	],
);

const time = (name: string) => timestamp(name, { withTimezone: true });
export const invitations = pgTable(
	"home_invitation",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		relationshipId: uuid("relationship_id")
			.notNull()
			.references(() => propertyRelationships.id),
		userId: text("user_id")
			.notNull()
			.references(() => user.id),
		email: text("email").notNull(),
		expiresOn: date("expires_on").notNull(),
		claimedAt: time("claimed_at"),
		approvedAt: time("approved_at"),
		approvedBy: text("approved_by").references(() => user.id),
		grantId: uuid("grant_id")
			.unique()
			.references(() => accessGrants.id),
		revokedAt: time("revoked_at"),
		revokedBy: text("revoked_by").references(() => user.id),
		...provenance(),
	},
	(t) => [
		index("home_invitation_user_idx").on(t.userId),
		index("home_invitation_relationship_idx").on(t.relationshipId),
		check(
			"home_approval",
			sql`(${t.approvedAt} is null and ${t.grantId} is null and ${t.approvedBy} is null) or
 (${t.claimedAt} is not null and ${t.approvedAt} is not null and ${t.approvedBy} is not null and ${t.grantId} is not null)`,
		),
	],
);

export const deliveryContacts = pgTable(
	"delivery_contact",
	{
		relationshipId: uuid("relationship_id")
			.primaryKey()
			.references(() => propertyRelationships.id),
		propertyId: uuid("property_id")
			.notNull()
			.references(() => properties.id),
		primary: boolean("primary_recipient").notNull(),
		...provenance(),
	},
	(t) => [
		uniqueIndex("delivery_primary_idx")
			.on(t.propertyId)
			.where(sql`${t.primary}`),
		index("delivery_property_idx").on(t.propertyId),
	],
);

// Each choice is a new snapshot. A contact correction copies the last one to the
// new details, without the choices whose channel was removed. `electronic` is the
// one answer about communication from the association. The three columns beside
// it follow it. They mean something of their own only where it is empty, on
// records from before the question was asked that way, and count until the
// person answers.
const personRef = () =>
	uuid("person_id")
		.notNull()
		.references(() => people.id);
export const contactChoices = pgTable(
	"contact_choice",
	{
		id: serial("id").primaryKey(),
		personId: personRef(),
		revision: integer("revision").notNull(),
		electronic: boolean("electronic"),
		postal: boolean("postal").notNull(),
		emailNotice: boolean("email_notice").notNull(),
		optionalNews: boolean("optional_news").notNull().default(false),
		shareName: boolean("share_name").notNull(),
		shareEmail: boolean("share_email").notNull(),
		sharePhone: boolean("share_phone").notNull(),
		shareAddress: boolean("share_address").notNull(),
		// How to reach the person. It does not decide how notices are delivered.
		contactBy: text("contact_by", { enum: contactWays }),
		confirmedOn: date("confirmed_on"),
		...provenance(),
	},
	(t) => [
		index("contact_choice_person_idx").on(t.personId, t.id),
		check(
			"directory_visibility",
			sql`${t.shareName} or not (${t.shareEmail} or ${t.sharePhone} or ${t.shareAddress})`,
		),
		check(
			"contact_choice_electronic",
			sql`${t.electronic} is null or (${t.emailNotice}=${t.electronic} and ${t.optionalNews}=${t.electronic} and not (${t.electronic} and ${t.postal}))`,
		),
		check(
			"contact_way",
			sql`${t.contactBy} in ('email','postal','phone','text','mobile')`,
		),
	],
);

export const contactIssues = pgTable(
	"contact_issue",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		personId: personRef(),
		channel: text("channel", { enum: ["email", "postal"] }).notNull(),
		address: text("address").notNull(),
		occurredOn: date("occurred_on").notNull(),
		resolvedAt: time("resolved_at"),
		resolvedBy: text("resolved_by").references(() => user.id),
		...provenance(),
	},
	(t) => [index("contact_issue_person_idx").on(t.personId, t.resolvedAt)],
);

export const contactCorrections = pgTable(
	"contact_correction",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		personId: personRef(),
		revision: integer("revision").notNull(),
		email: text("email"),
		mailingAddress: text("mailing_address"),
		phone: text("phone"),
		accepted: boolean("accepted"),
		reviewedAt: time("reviewed_at"),
		reviewedBy: text("reviewed_by").references(() => user.id),
		...provenance(),
	},
	(t) => [
		uniqueIndex("correction_pending_idx")
			.on(t.personId)
			.where(sql`${t.reviewedAt} is null`),
	],
);
