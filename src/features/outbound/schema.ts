import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	index,
	integer,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { user } from "#/db/schema";
import type { HeldKind } from "./model";

const instant = (key: string) => timestamp(key, { withTimezone: true });

// One row for the installation. Without it, every sender acts as if mail were
// limited to administrators.
export const mailRestriction = pgTable(
	"mail_restriction",
	{
		singleton: boolean("singleton").primaryKey().default(true),
		limited: boolean("limited").notNull().default(true),
		addresses: text("addresses").array().notNull().default([]),
		domains: text("domains").array().notNull().default([]),
		officeHolders: boolean("office_holders").notNull().default(false),
		revision: integer("revision").notNull().default(0),
		changedAt: instant("changed_at").notNull().defaultNow(),
		changedBy: text("changed_by").references(() => user.id),
		// An administrator saw this state and said that it is right. Until then
		// every administrator is asked.
		confirmedAt: instant("confirmed_at"),
		confirmedBy: text("confirmed_by").references(() => user.id),
	},
	(t) => [check("mail_restriction_singleton", sql`${t.singleton}`)],
);

// Addresses that several people read: a group or a role mailbox. Mail to one
// reaches whoever reads it that day, so none stands for one person.
export const sharedAddresses = pgTable(
	"shared_address",
	{
		address: text("address").primaryKey(),
		createdAt: instant("created_at").notNull().defaultNow(),
		createdBy: text("created_by")
			.notNull()
			.references(() => user.id),
	},
	(t) => [check("shared_address_lower", sql`${t.address}=lower(${t.address})`)],
);

// A message that was not sent because of the restriction. The text of a message
// stays in the record of its own feature. Only an invitation, which has no such
// record and carries no credential, is kept here, encrypted.
export const heldMail = pgTable(
	"held_mail",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		kind: text("kind").$type<HeldKind>().notNull(),
		// The record of the feature that sends it again, or the address for
		// account mail.
		ref: text("ref").notNull(),
		recipients: text("recipients").array().notNull(),
		subject: text("subject").notNull(),
		blocked: integer("blocked").notNull(),
		state: text("state", { enum: ["held", "released", "sent", "discarded"] })
			.notNull()
			.default("held"),
		attempts: integer("attempts").notNull().default(1),
		sealed: text("sealed"),
		createdAt: instant("created_at").notNull().defaultNow(),
		updatedAt: instant("updated_at").notNull().defaultNow(),
		resolvedBy: text("resolved_by").references(() => user.id),
	},
	(t) => [
		uniqueIndex("held_mail_once")
			.on(t.kind, t.ref)
			.where(sql`${t.state}='held'`),
		index("held_mail_state_idx").on(t.state, t.createdAt),
		index("held_mail_ref_idx").on(t.ref),
		check(
			"held_mail_sealed",
			sql`${t.sealed} is null or (${t.kind}='account.invitation' and ${t.state}='held')`,
		),
	],
);
