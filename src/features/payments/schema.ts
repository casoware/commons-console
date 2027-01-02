import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	date,
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	serial,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import {
	offices,
	people,
	properties,
	propertyRelationships,
	user,
} from "../../db/schema";
import { bankTransactions } from "../accounting/finance-schema";
import { journalEntries } from "../accounting/schema";
import { invoices, receipts } from "../billing/schema";
import type { Checkout, Config, Method, Movement, Rule } from "./model";

const id = () => uuid("id").primaryKey().defaultRandom();
const time = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => bigint(name, { mode: "number" }).notNull();
const created = () => time("created_at").defaultNow().notNull();
const author = () => ({
	actorId: text("actor_id")
		.notNull()
		.references(() => user.id),
	officeId: uuid("office_id").references(() => offices.id),
	createdAt: created(),
});
const bill = () =>
	uuid("invoice_id")
		.notNull()
		.references(() => invoices.id);
const home = () => ({
	userId: text("user_id")
		.notNull()
		.references(() => user.id),
	payerId: uuid("payer_id")
		.notNull()
		.references(() => people.id),
	propertyId: uuid("property_id")
		.notNull()
		.references(() => properties.id),
	relationshipId: uuid("relationship_id")
		.notNull()
		.references(() => propertyRelationships.id),
});
export const merchantSettings = pgTable("merchant_settings", {
	...author(),
	revision: integer("revision").primaryKey(),
	merchant: text("merchant").notNull(),
	settings: jsonb("settings").$type<Config>().notNull(),
});
export const mandates = pgTable(
	"payment_mandate",
	{
		id: id(),
		...home(),
		invoiceId: bill(),
		merchant: text("merchant").notNull(),
		revision: integer("revision")
			.notNull()
			.references(() => merchantSettings.revision),
		method: text("method").$type<Method>().notNull(),
		terms: jsonb("terms")
			.$type<NonNullable<Checkout["automatic"]>["terms"]>()
			.notNull(),
		acceptedAt: created(),
		cancelledAt: time("cancelled_at"),
		customer: text("customer"),
		paymentMethod: text("payment_method"),
		providerMandate: text("provider_mandate"),
	},
	(t) => [
		index("mandate_owner").on(t.userId, t.propertyId),
		index("mandate_link").on(t.relationshipId),
		uniqueIndex("mandate_active")
			.on(t.invoiceId, t.userId)
			.where(sql`${t.cancelledAt} is null`),
	],
);
export const attempts = pgTable(
	"payment_attempt",
	{
		id: id(),
		...home(),
		// The first invoice it pays, which names the fund. An automatic debit pays
		// this one only. What it pays on each is in its parts.
		invoiceId: bill(),
		merchant: text("merchant").notNull(),
		revision: integer("revision")
			.notNull()
			.references(() => merchantSettings.revision),
		method: text("method").$type<Method>().notNull(),
		amount: money("amount"),
		recovery: money("recovery"),
		mandateId: uuid("mandate_id").references(() => mandates.id),
		dueOn: date("due_on"),
		createdAt: created(),
		returnUrl: text("return_url").notNull(),
		session: text("session").unique(),
		intent: text("intent").unique(),
		charge: text("charge").unique(),
		state: text("state")
			.$type<
				| "reserved"
				| "open"
				| "processing"
				| "paid"
				| "failed"
				| "disputed"
				| "returned"
				| "partial"
			>()
			.notNull(),
		receiptId: uuid("receipt_id").references(() => receipts.id),
		disputed: boolean("disputed").notNull().default(false),
		adjustment: jsonb("adjustment").$type<{
			movement: Movement;
			principal: number;
			recovery: number;
		}>(),
		revisionToken: integer("revision_token").default(0).notNull(),
	},
	(t) => [
		index("attempt_invoice").on(t.invoiceId, t.state),
		index("attempt_user").on(t.userId, t.propertyId),
		uniqueIndex("automatic_installment").on(t.invoiceId, t.dueOn),
		check(
			"attempt_money",
			sql`${t.amount}>0 and ${t.recovery}>=0 and ${t.recovery}+${t.amount}<=99999999`,
		),
	],
);
// What one payment reserves on each invoice, and later settles there.
export const attemptParts = pgTable(
	"payment_attempt_part",
	{
		attemptId: uuid("attempt_id")
			.notNull()
			.references(() => attempts.id),
		invoiceId: bill(),
		cents: money("cents"),
	},
	(t) => [
		primaryKey({ columns: [t.attemptId, t.invoiceId] }),
		index("attempt_part_invoice").on(t.invoiceId),
		check("attempt_part_amount", sql`${t.cents}>0`),
	],
);
export const processorEvents = pgTable(
	"processor_event",
	{
		id: id(),
		merchant: text("merchant").notNull(),
		nativeId: text("native_id").notNull(),
		digest: text("digest").notNull(),
		kind: text("kind").notNull(),
		resource: text("resource"),
		createdAt: created(),
		attemptId: uuid("attempt_id").references(() => attempts.id),
		processedAt: time("processed_at"),
	},
	(t) => [
		uniqueIndex("processor_identity").on(t.merchant, t.nativeId),
		index("processor_attempt").on(t.attemptId),
	],
);
export const stripePayouts = pgTable("stripe_payout", {
	id: id(),
	merchant: text("merchant").notNull(),
	remoteId: text("remote_id").unique().notNull(),
	amount: money("amount"),
	arrival: date("arrival").notNull(),
	state: text("state").notNull(),
	parts: jsonb("parts").$type<Movement[]>().notNull(),
	entryId: uuid("entry_id")
		.unique()
		.references(() => journalEntries.id),
	bankLineId: uuid("bank_line_id")
		.unique()
		.references(() => bankTransactions.id),
	createdAt: created(),
});
export const processorMovements = pgTable(
	"processor_movement",
	{
		id: text("id").primaryKey(),
		attemptId: uuid("attempt_id")
			.notNull()
			.references(() => attempts.id),
		recoveryDelta: bigint("recovery_delta", { mode: "number" }),
		receiptRecovery: bigint("receipt_recovery", { mode: "number" }),
		review: jsonb("review").$type<{
			actorId: string;
			officeId: string | null;
			reason: string;
			invoiceCents: number;
			feeCents: number;
		}>(),
		movement: jsonb("movement").$type<Movement>().notNull(),
		payoutId: uuid("payout_id").references(() => stripePayouts.id),
		receiptId: uuid("receipt_id").references(() => receipts.id),
		entryId: uuid("entry_id").references(() => journalEntries.id),
		createdAt: created(),
	},
	(t) => [
		index("movement_attempt").on(t.attemptId),
		index("movement_payout").on(t.payoutId),
	],
);
export const mandateNotices = pgTable(
	"mandate_notice",
	{
		id: id(),
		mandateId: uuid("mandate_id")
			.notNull()
			.references(() => mandates.id),
		dueOn: date("due_on").notNull(),
		amount: money("amount"),
		state: text("state").notNull(),
		sentOn: date("sent_on"),
		createdAt: created(),
	},
	(t) => [uniqueIndex("mandate_notice_once").on(t.mandateId, t.dueOn)],
);
export const collectionRules = pgTable(
	"collection_rule",
	{
		...author(),
		revision: serial("revision").primaryKey(),
		scope: text("scope").notNull(),
		rule: jsonb("rule").$type<Rule>(),
		reason: text("reason").notNull(),
	},
	(t) => [index("rule_scope").on(t.scope)],
);
export const collectionEvents = pgTable(
	"collection_event",
	{
		...author(),
		id: id(),
		invoiceId: bill(),
		kind: text("kind").notNull(),
		reason: text("reason").notNull(),
		day: date("day").notNull(),
		chargeId: uuid("charge_id")
			.unique()
			.references(() => invoices.id),
		revision: integer("revision").references(() => collectionRules.revision),
	},
	(t) => [
		index("collection_invoice").on(t.invoiceId, t.createdAt),
		uniqueIndex("collection_once")
			.on(t.invoiceId, t.day, t.kind)
			.where(sql`${t.chargeId} is not null`),
	],
);
/**
 * A late charge: a line that the rule adds to an invoice while an installment
 * stays open, with an entry of its own. What was issued never changes. A line
 * that is taken back stays, with the reason and the reversal of its entry.
 */
export const invoiceCharges = pgTable(
	"invoice_charge",
	{
		...author(),
		id: id(),
		invoiceId: bill(),
		// Payments are applied to it by this number, which goes on after those of
		// the installments.
		position: integer("position").notNull(),
		// The installment it is for, and the how-many-th charge of it, from 0.
		installment: integer("installment").notNull(),
		// Empty for one that the earlier system charged. The rule never asked for it.
		cycle: integer("cycle"),
		revision: integer("revision").references(() => collectionRules.revision),
		day: date("day").notNull(),
		// The month that somebody named for it, such as 2026-03. Empty for one that
		// the rule added by itself.
		month: text("month"),
		// The imported invoice that was this late fee until it moved here.
		carriedFrom: uuid("carried_from").references(() => invoices.id),
		cents: money("cents"),
		note: text("note"),
		entryId: uuid("entry_id")
			.notNull()
			.unique()
			.references(() => journalEntries.id),
		removedOn: date("removed_on"),
		removedAt: time("removed_at"),
		// Nobody, if the rule took it back.
		removedBy: text("removed_by").references(() => user.id),
		reason: text("reason"),
		removalId: uuid("removal_id")
			.unique()
			.references(() => journalEntries.id),
	},
	(t) => [
		uniqueIndex("invoice_charge_position").on(t.invoiceId, t.position),
		// One charge stands for each cycle of an installment.
		uniqueIndex("invoice_charge_cycle")
			.on(t.invoiceId, t.installment, t.cycle)
			.where(sql`${t.removalId} is null`),
		index("invoice_charge_carried").on(t.carriedFrom),
		check("invoice_charge_cents", sql`${t.cents}>0`),
		check(
			"invoice_charge_carried",
			sql`num_nonnulls(${t.cycle},${t.revision})=(case when ${t.carriedFrom} is null then 2 else 0 end) and (${t.carriedFrom} is null or ${t.month} is not null)`,
		),
		check(
			"invoice_charge_removal",
			sql`num_nonnulls(${t.removalId},${t.removedOn},${t.removedAt},${t.reason}) in (0,4)`,
		),
	],
);
export const invoiceRecurrences = pgTable(
	"invoice_recurrence",
	{
		...author(),
		id: id(),
		invoiceId: bill(),
		frequency: text("frequency")
			.$type<"monthly" | "quarterly" | "annually">()
			.notNull(),
		first: date("first").notNull(),
		next: date("next").notNull(),
		through: date("through").notNull(),
		dueDays: integer("due_days").notNull(),
		stoppedAt: time("stopped_at"),
	},
	(t) => [
		uniqueIndex("invoice_recurrence_once")
			.on(t.invoiceId)
			.where(sql`${t.stoppedAt} is null`),
	],
);
