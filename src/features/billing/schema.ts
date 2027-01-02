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
	serial,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import {
	documentVersions,
	offices,
	people,
	properties,
	user,
} from "../../db/schema";
import { bankAccounts } from "../accounting/finance-schema";
import { funds, journalEntries } from "../accounting/schema";
import type { CycleData, CycleKind, CycleSettings, ItemState } from "./cycle";
import type {
	Delivery,
	DeliveryState,
	Installment,
	Item,
	PaymentInput,
	Policy,
	Recipient,
	Run,
	RunPreview,
	Snapshot,
} from "./model";

const time = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => bigint(name, { mode: "number" }).notNull();
const actor = () => ({
	actorId: text("actor_id")
		.notNull()
		.references(() => user.id),
	officeId: uuid("office_id").references(() => offices.id),
	createdAt: time("created_at").defaultNow().notNull(),
});
const dimensions = () => ({
	fundId: uuid("fund_id")
		.notNull()
		.references(() => funds.id),
	propertyId: uuid("property_id").references(() => properties.id),
	payerId: uuid("payer_id")
		.notNull()
		.references(() => people.id),
});
const entry = (name: string) =>
	uuid(name)
		.unique()
		.references(() => journalEntries.id);

export const billingLogos = pgTable("billing_logo", {
	digest: text("digest").primaryKey(),
	storageKey: text("storage_key").notNull().unique(),
});
export const billingPolicies = pgTable("billing_policy", {
	revision: integer("revision").primaryKey(),
	settings: jsonb("settings").$type<Policy>().notNull(),
	...actor(),
});

export const assessmentRuns = pgTable("assessment_run", {
	id: uuid("id").primaryKey(),
	...actor(),
	settings: jsonb("settings").$type<Run>().notNull(),
	preview: jsonb("preview").$type<RunPreview>().notNull(),
	issuedAt: time("issued_at"),
});

export const invoices = pgTable(
	"invoice",
	{
		id: uuid("id").primaryKey(),
		...actor(),
		...dimensions(),
		imported: boolean("imported").notNull().default(false),
		// An imported balance that came under the late charge rule on this day. The
		// rule charges nothing for a day before it.
		lateFrom: date("late_from"),
		number: serial("number").notNull().unique(),
		runId: uuid("run_id").references(() => assessmentRuns.id),
		annualYear: integer("annual_year"),
		issueDate: date("issue_date").notNull(),
		items: jsonb("items").$type<Item[]>().notNull(),
		installments: jsonb("installments").$type<Installment[]>().notNull(),
		totalCents: money("total_cents"),
		snapshot: jsonb("snapshot").$type<Snapshot>().notNull(),
		attachmentId: uuid("attachment_id").references(() => documentVersions.id),
		fingerprint: text("fingerprint").notNull(),
		entryId: entry("entry_id"),
		voidEntryId: entry("void_entry_id"),
		issuedAt: time("issued_at"),
		pdfKey: text("pdf_key").unique(),
		pdfHash: text("pdf_hash"),
	},
	(t) => [
		uniqueIndex("assessment_obligation").on(t.runId, t.propertyId),
		uniqueIndex("annual_obligation")
			.on(t.annualYear, t.propertyId)
			.where(sql`${t.voidEntryId} is null`),
		index("invoice_property").on(t.propertyId, t.issueDate),
		index("invoice_payer").on(t.payerId),
		index("invoice_fund").on(t.fundId),
		index("invoice_attachment").on(t.attachmentId),
		check(
			"invoice_amount",
			sql`${t.totalCents} between 1 and 9007199254740991`,
		),
		check(
			"invoice_issue",
			sql`num_nonnulls(${t.entryId},${t.issuedAt},${t.pdfKey},${t.pdfHash}) in (0,4)`,
		),
	],
);
export const deposits = pgTable(
	"deposit_batch",
	{
		id: uuid("id").primaryKey(),
		...actor(),
		bankId: uuid("bank_id")
			.notNull()
			.references(() => bankAccounts.id),
		depositedOn: date("deposited_on").notNull(),
		reference: text("reference").notNull(),
		totalCents: money("total_cents"),
		entryId: entry("entry_id").notNull(),
		// A reversal releases the receipts for another deposit. The batch keeps
		// the list of what it held.
		reversalId: entry("reversal_id"),
		reversedReceipts: uuid("reversed_receipts").array(),
	},
	(t) => [
		index("deposit_bank").on(t.bankId, t.depositedOn),
		check(
			"deposit_reversed",
			sql`(${t.reversalId} is null)=(${t.reversedReceipts} is null)`,
		),
	],
);

export const receipts = pgTable(
	"billing_receipt",
	{
		id: uuid("id").primaryKey(),
		...actor(),
		...dimensions(),
		imported: boolean("imported").notNull().default(false),
		kind: text("kind").$type<PaymentInput["kind"] | "freed">().notNull(),
		reference: text("reference").notNull(),
		// When the association got it. The accounting date is that of the entry.
		receivedOn: date("received_on").notNull(),
		amount: money("amount"),
		creditDelta: money("credit_delta"),
		payer: jsonb("payer").$type<Recipient>().notNull(),
		fingerprint: text("fingerprint").notNull(),
		entryId: entry("entry_id").notNull(),
		reversalId: entry("reversal_id"),
		returnId: entry("return_id"),
		reason: text("reason"),
		depositId: uuid("deposit_id").references(() => deposits.id),
		// The payment whose money this credit is, after the charge it paid was
		// removed. Its one allocation takes the amount off that charge.
		freedFrom: uuid("freed_from").references((): AnyPgColumn => receipts.id),
	},
	(t) => [
		index("receipt_credit").on(t.payerId, t.fundId, t.propertyId),
		index("receipt_property").on(t.propertyId),
		index("receipt_fund").on(t.fundId),
		index("receipt_deposit").on(t.depositId),
		index("receipt_freed").on(t.freedFrom),
		check(
			"receipt_source",
			sql`(${t.kind}='freed')=(${t.freedFrom} is not null)`,
		),
		check("receipt_amount", sql`${t.amount} between 1 and 9007199254740991`),
		uniqueIndex("check_reference")
			.on(t.payerId, t.reference, t.receivedOn)
			.where(sql`${t.kind}='check' and ${t.reversalId} is null`),
	],
);
export const allocations = pgTable(
	"receipt_allocation",
	{
		invoiceId: uuid("invoice_id")
			.notNull()
			.references(() => invoices.id),
		position: integer("position").notNull(),
		receiptId: uuid("receipt_id")
			.notNull()
			.references(() => receipts.id),
		cents: money("cents"),
	},
	(t) => [
		uniqueIndex("receipt_installment").on(t.receiptId, t.invoiceId, t.position),
		index("allocation_invoice").on(t.invoiceId, t.position),
		check("allocation_amount", sql`${t.cents}<>0 and ${t.position}>=0`),
	],
);

export const billingDeliveries = pgTable(
	"billing_delivery",
	{
		id: uuid("id").primaryKey(),
		...actor(),
		invoiceId: uuid("invoice_id").references(() => invoices.id),
		receiptId: uuid("receipt_id").references(() => receipts.id),
		method: text("method").$type<Delivery["method"]>().notNull(),
		destination: text("destination").notNull(),
		sentOn: date("sent_on"),
		state: text("state").$type<DeliveryState>().notNull(),
	},
	(t) => [
		index("delivery_invoice").on(t.invoiceId),
		index("delivery_receipt").on(t.receiptId),
		check(
			"delivery_target",
			sql`num_nonnulls(${t.invoiceId},${t.receiptId})=1`,
		),
	],
);

// Each change is a new revision, and what went out names its own.
export const cyclePolicies = pgTable("billing_cycle_policy", {
	revision: serial("revision").primaryKey(),
	settings: jsonb("settings").$type<CycleSettings>().notNull(),
	// Only days after this one count, so a new schedule sends nothing for the past.
	since: date("since").notNull(),
	...actor(),
});
/** The statements of one cycle day, or the reminders of one due date. */
export const cycles = pgTable(
	"billing_cycle",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		kind: text("kind").$type<CycleKind>().notNull(),
		day: date("day").notNull(),
		// Empty if somebody skipped it.
		madeOn: date("made_on"),
		revision: integer("revision")
			.notNull()
			.references(() => cyclePolicies.revision),
		// Who ran or skipped it, and why. Empty if it ran by itself.
		actorId: text("actor_id").references(() => user.id),
		officeId: uuid("office_id").references(() => offices.id),
		reason: text("reason"),
		lateCount: integer("late_count").notNull().default(0),
		lateCents: money("late_cents").default(0),
		packKey: text("pack_key").unique(),
		packHash: text("pack_hash"),
		askedOn: date("asked_on"),
		mailedOn: date("mailed_on"),
		mailedBy: text("mailed_by").references(() => user.id),
		createdAt: time("created_at").defaultNow().notNull(),
	},
	(t) => [
		uniqueIndex("billing_cycle_day").on(t.kind, t.day),
		check(
			"billing_cycle_skipped",
			sql`${t.madeOn} is not null or (${t.actorId} is not null and ${t.reason} is not null)`,
		),
		check(
			"billing_cycle_pack",
			sql`num_nonnulls(${t.packKey},${t.packHash}) in (0,2)`,
		),
		check(
			"billing_cycle_mailed",
			sql`num_nonnulls(${t.mailedOn},${t.mailedBy}) in (0,2) and (${t.mailedOn} is null or ${t.packKey} is not null)`,
		),
	],
);
/** What one home gets in a cycle. Never two for the same home. */
export const cycleItems = pgTable(
	"billing_cycle_item",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		cycleId: uuid("cycle_id")
			.notNull()
			.references(() => cycles.id),
		propertyId: uuid("property_id")
			.notNull()
			.references(() => properties.id),
		personId: uuid("person_id").references(() => people.id),
		// The mailing order.
		position: integer("position").notNull(),
		email: text("email"),
		state: text("state").$type<ItemState>().notNull(),
		data: jsonb("data").$type<CycleData>().notNull(),
		sentOn: date("sent_on"),
		createdAt: time("created_at").defaultNow().notNull(),
	},
	(t) => [
		uniqueIndex("billing_cycle_home").on(t.cycleId, t.propertyId),
		index("cycle_item_property").on(t.propertyId, t.createdAt),
		index("cycle_item_person").on(t.personId),
		index("cycle_item_queued").on(t.createdAt).where(sql`${t.state}='queued'`),
	],
);
