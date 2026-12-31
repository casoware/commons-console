import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	date,
	index,
	integer,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import {
	accessGrants,
	bankAccounts,
	funds,
	journalEntries,
	ledgerAccounts,
	mailMessages,
	offices,
	user,
} from "#/db/schema";

const id = () => uuid("id").primaryKey().defaultRandom();
const cents = (name: string) => bigint(name, { mode: "number" });
const money = () => ({
	cents: cents("cents").notNull(),
	currency: text("currency").notNull().default("USD"),
});
const revision = () => integer("revision").notNull().default(1);
const created = () =>
	timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const author = () => ({
	actorId: text("actor_id")
		.notNull()
		.references(() => user.id),
	officeId: uuid("office_id").references(() => offices.id),
	createdAt: created(),
});
const strings = (name: string) => text(name).array().notNull().default([]);

export const vendors = pgTable(
	"vendor",
	{
		id: id(),
		displayName: text("display_name").notNull(),
		legalName: text("legal_name").notNull(),
		categories: strings("categories"),
		contacts: text("contacts").notNull(),
		preferred: text("preferred").notNull(),
		terms: text("terms").notNull(),
		notes: text("notes").notNull(),
		assignments: text("assignments").notNull(),
		responsibleOfficeId: uuid("responsible_office_id").references(
			() => offices.id,
		),
		active: boolean("active").notNull().default(true),
		revision: revision(),
	},
	(t) => [
		index("vendor_name").on(t.displayName),
		index("vendor_office").on(t.responsibleOfficeId),
	],
);

const vendor = () => uuid("vendor_id").references(() => vendors.id);
export const vendorPrivate = pgTable("vendor_private", {
	vendorId: vendor().primaryKey(),
	encrypted: text("encrypted").notNull(),
	revision: revision(),
});

// Approval authority is opt-in and ends with its underlying grant.
// The office's current holder or a dated delegate exercises the same limit.
export const payableAuthority = pgTable(
	"payable_authority",
	{
		grantId: uuid("grant_id")
			.primaryKey()
			.references(() => accessGrants.id),
		maximum: cents("maximum"),
		allowPreparer: boolean("allow_preparer").notNull(),
		enabled: boolean("enabled").notNull(),
		revision: revision(),
	},
	(t) => [
		check(
			"payable_threshold",
			sql`${t.maximum} is null or ${t.maximum} between 1 and 9007199254740991`,
		),
	],
);
export const vendorConflicts = pgTable(
	"vendor_conflict",
	{
		id: id(),
		vendorId: vendor().notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id),
		...author(),
		resolvedAt: timestamp("resolved_at", { withTimezone: true }),
	},
	(t) => [
		uniqueIndex("vendor_conflict_person")
			.on(t.vendorId, t.userId)
			.where(sql`${t.resolvedAt} is null`),
		index("vendor_conflict_user").on(t.userId),
	],
);

export const payables = pgTable(
	"payable",
	{
		id: id(),
		kind: text("kind", {
			enum: ["bill", "expense", "reimbursement", "credit"],
		}).notNull(),
		vendorId: vendor(),
		claimantId: text("claimant_id").references(() => user.id),
		payee: text("payee").notNull(),
		invoiceNumber: text("invoice_number").notNull(),
		description: text("description").notNull(),
		fundId: uuid("fund_id")
			.notNull()
			.references(() => funds.id),
		accountId: uuid("account_id")
			.notNull()
			.references(() => ledgerAccounts.id),
		controlId: uuid("control_id").references(() => ledgerAccounts.id),
		...money(),
		settled: cents("settled").notNull().default(0),
		serviceDate: date("service_date").notNull(),
		dueDate: date("due_date"),
		state: text("state", {
			enum: [
				"draft",
				"review",
				"returned",
				"rejected",
				"approved",
				"partial",
				"paid",
				"applied",
			],
		})
			.notNull()
			.default("draft"),
		entryId: uuid("entry_id").references(() => journalEntries.id),
		revision: revision(),
		...author(),
	},
	(t) => [
		index("payable_vendor_invoice").on(t.vendorId, t.invoiceNumber),
		index("payable_claimant").on(t.claimantId),
		index("payable_account").on(t.accountId),
		index("payable_fund").on(t.fundId),
		index("payable_actor").on(t.actorId),
		index("payable_due").on(t.state, t.dueDate),
		uniqueIndex("payable_entry").on(t.entryId),
		check(
			"payable_kind",
			sql`${t.kind} in ('bill','expense','credit','reimbursement') and (${t.kind}='reimbursement')=(${t.vendorId} is null) and (${t.kind}='reimbursement')=(${t.claimantId} is not null)`,
		),
		check(
			"payable_usd",
			sql`${t.currency}='USD' and ${t.cents} between 1 and 9007199254740991 and ${t.settled} between 0 and ${t.cents}`,
		),
		check(
			"payable_step",
			sql`((${t.state} in ('draft','review','returned','rejected') and ${t.entryId} is null and ${t.controlId} is null and ${t.settled}=0) or
 (${t.entryId} is not null and ${t.controlId} is not null and ((${t.state}='approved' and ${t.settled}=0) or
 (${t.state}='partial' and ${t.settled}>0 and ${t.settled}<${t.cents}) or (${t.state} in ('paid','applied') and ${t.settled}=${t.cents}))))`,
		),
	],
);
const payable = () =>
	uuid("payable_id")
		.notNull()
		.references(() => payables.id);
export const payableCredits = pgTable(
	"payable_credit",
	{
		payableId: payable().primaryKey(),
		originalId: uuid("original_id")
			.notNull()
			.references(() => payables.id),
	},
	(t) => [
		index("payable_credit_original").on(t.originalId),
		check("payable_credit_link", sql`${t.payableId}<>${t.originalId}`),
	],
);
export const payableEvidence = pgTable(
	"payable_evidence",
	{
		id: id(),
		payableId: payable(),
		...author(),
		messageId: uuid("message_id").references(() => mailMessages.id),
		storageKey: text("storage_key").unique(),
		name: text("name"),
		digest: text("digest"),
		bytes: integer("bytes"),
	},
	(t) => [
		index("payable_evidence_message").on(t.messageId),
		index("payable_evidence_bill").on(t.payableId),
		index("payable_evidence_digest").on(t.digest),
		check(
			"payable_evidence_source",
			sql`(${t.messageId} is not null and ${t.storageKey} is null and ${t.name} is null and ${t.bytes} is null and ${t.digest} is null) or
 (${t.messageId} is null and ${t.storageKey} is not null and ${t.name} is not null and ${t.bytes} is not null and ${t.bytes}>0 and ${t.digest} is not null)`,
		),
	],
);
export const payableHistory = pgTable(
	"payable_history",
	{
		id: id(),
		payableId: payable(),
		action: text("action").notNull(),
		reason: text("reason").notNull(),
		...author(),
	},
	(t) => [
		index("payable_history_bill").on(t.payableId, t.createdAt),
		index("payable_history_actor").on(t.actorId),
	],
);
export const payablePayments = pgTable(
	"payable_payment",
	{
		id: id(),
		payableId: payable(),
		...money(),
		...author(),
		method: text("method", { enum: ["check", "external"] }).notNull(),
		reference: text("reference").notNull(),
		paidOn: date("paid_on").notNull(),
		bankId: uuid("bank_id")
			.notNull()
			.references(() => bankAccounts.id),
		entryId: uuid("entry_id")
			.notNull()
			.references(() => journalEntries.id),
	},
	(t) => [
		uniqueIndex("payable_payment_entry").on(t.entryId),
		uniqueIndex("payable_payment_ref").on(t.payableId, t.bankId, t.reference),
		index("payable_payment_bank").on(t.bankId),
		index("payable_payment_actor").on(t.actorId),
		check(
			"payable_payment_amount",
			sql`${t.currency}='USD' and ${t.cents} between 1 and 9007199254740991 and ${t.method} in ('check','external')`,
		),
	],
);
