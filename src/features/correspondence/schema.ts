import { sql } from "drizzle-orm";
import {
	check,
	date,
	index,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import {
	documentVersions,
	invoices,
	journalEntries,
	mailThreads,
	matters,
	meetingResolutions,
	offices,
	payables,
	people,
	properties,
	submissions,
	user,
	vendors,
} from "#/db/schema";
export const correspondence = pgTable(
	"correspondence",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		thread: uuid("thread_id").references(() => mailThreads.id),
		property: uuid("property_id").references(() => properties.id),
		person: uuid("person_id").references(() => people.id),
		submission: uuid("submission_id").references(() => submissions.id),
		vendor: uuid("vendor_id").references(() => vendors.id),
		payable: uuid("payable_id").references(() => payables.id),
		invoice: uuid("invoice_id").references(() => invoices.id),
		resolution: uuid("resolution_id").references(() => meetingResolutions.id),
		entry: uuid("entry_id").references(() => journalEntries.id),
		matter: uuid("matter_id").references(() => matters.id),
		channel: text("channel", {
			enum: ["email", "telephone", "postal"],
		}).notNull(),
		evidence: uuid("evidence_id").references(() => documentVersions.id),
		occurred: date("occurred"),
		direction: text("direction", { enum: ["incoming", "outgoing"] }),
		contact: text("contact"),
		summary: text("summary"),
		actorId: text("actor_id")
			.notNull()
			.references(() => user.id),
		officeId: uuid("office_id").references(() => offices.id),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
		withdrawnBy: text("withdrawn_by").references(() => user.id),
		reason: text("reason"),
	},
	(t) => [
		index("correspondence_thread").on(t.thread),
		index("correspondence_evidence").on(t.evidence),
		...(
			[
				"property",
				"person",
				"submission",
				"vendor",
				"payable",
				"invoice",
				"resolution",
				"entry",
				"matter",
			] as const
		).map((key) =>
			uniqueIndex(`correspondence_${key}`)
				.on(t[key], t.thread)
				.where(sql`${t.withdrawnAt} is null`),
		),
		check(
			"correspondence_target",
			sql`num_nonnulls(${t.person},${t.property},${t.submission},${t.vendor},${t.payable},${t.invoice},${t.resolution},${t.entry},${t.matter})=1`,
		),
		check(
			"correspondence_channel",
			sql`(${t.channel}='email' and ${t.thread} is not null and num_nonnulls(${t.evidence},${t.occurred},${t.direction},${t.contact},${t.summary})=0) or (${t.channel} in ('telephone','postal') and ${t.thread} is null and num_nonnulls(${t.occurred},${t.direction},${t.contact},${t.summary})=4)`,
		),
		check(
			"correspondence_withdrawn",
			sql`num_nonnulls(${t.withdrawnAt},${t.withdrawnBy},${t.reason}) in (0,3)`,
		),
	],
);
