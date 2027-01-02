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
	meetingResolutions,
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
				"void",
			],
		})
			.notNull()
			.default("draft"),
		entryId: uuid("entry_id").references(() => journalEntries.id),
		// Reverses the accrual still unpaid. A voided record keeps what was settled.
		voidEntryId: uuid("void_entry_id").references(() => journalEntries.id),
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
		uniqueIndex("payable_void_entry").on(t.voidEntryId),
		check(
			"payable_voided",
			sql`(${t.state}='void')=(${t.voidEntryId} is not null)`,
		),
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
 (${t.state}='partial' and ${t.settled}>0 and ${t.settled}<${t.cents}) or (${t.state}='void' and ${t.settled}<${t.cents}) or (${t.state} in ('paid','applied') and ${t.settled}=${t.cents}))))`,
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
		voidEntryId: uuid("void_entry_id").references(() => journalEntries.id),
	},
	(t) => [
		uniqueIndex("payable_payment_entry").on(t.entryId),
		uniqueIndex("payable_payment_void_entry").on(t.voidEntryId),
		// A voided check can be recorded again with the right amount.
		uniqueIndex("payable_payment_ref")
			.on(t.payableId, t.bankId, t.reference)
			.where(sql`${t.voidEntryId} is null`),
		index("payable_payment_bank").on(t.bankId),
		index("payable_payment_actor").on(t.actorId),
		check(
			"payable_payment_amount",
			sql`${t.currency}='USD' and ${t.cents} between 1 and 9007199254740991 and ${t.method} in ('check','external')`,
		),
	],
);

export const vendorBids = pgTable(
	"vendor_bid",
	{
		id: id(),
		vendorId: vendor().notNull(),
		project: text("project").notNull(),
		scope: text("scope").notNull(),
		basis: text("basis").notNull(),
		...money(),
		// None for what stands for a contract that was recorded without proposals.
		received: date("received"),
		...author(),
	},
	(t) => [
		index("bid_project").on(t.project),
		index("bid_vendor").on(t.vendorId),
		check(
			"bid_amount",
			sql`${t.currency}='USD' and ${t.cents} between 1 and 9007199254740991`,
		),
	],
);
const bid = () => uuid("bid_id").references(() => vendorBids.id);
export const vendorContracts = pgTable(
	"vendor_contract",
	{
		id: id(),
		bidId: bid().notNull().unique(),
		project: text("project").notNull().unique(),
		resolutionId: uuid("resolution_id").references(() => meetingResolutions.id),
		rationale: text("rationale").notNull(),
		starts: date("starts").notNull(),
		ends: date("ends"),
		expiresReminder: date("expires_reminder"),
		renewOpens: date("renew_opens"),
		renewBy: date("renew_by"),
		renewReminder: date("renew_reminder"),
		cancelOpens: date("cancel_opens"),
		cancelBy: date("cancel_by"),
		cancelReminder: date("cancel_reminder"),
		...author(),
	},
	(t) => [
		index("contract_resolution").on(t.resolutionId),
		check(
			"contract_dates",
			sql`
 (${t.ends} is null or ${t.ends}>=${t.starts}) and (${t.expiresReminder} is null or (${t.ends} is not null and ${t.expiresReminder}<${t.ends}))
 and (${t.renewOpens} is null or (${t.renewBy} is not null and ${t.renewOpens}<=${t.renewBy})) and (${t.renewReminder} is null or (${t.renewBy} is not null and ${t.renewReminder}<${t.renewBy}))
 and (${t.cancelOpens} is null or (${t.cancelBy} is not null and ${t.cancelOpens}<=${t.cancelBy})) and (${t.cancelReminder} is null or (${t.cancelBy} is not null and ${t.cancelReminder}<${t.cancelBy}))`,
		),
	],
);
export const vendorRecords = pgTable(
	"vendor_record",
	{
		id: id(),
		vendorId: vendor().notNull(),
		bidId: bid(),
		kind: text("kind", {
			enum: ["insurance", "license", "tax", "agreement", "service"],
		}).notNull(),
		label: text("label").notNull(),
		details: text("details").notNull(),
		effective: date("effective").notNull(),
		expires: date("expires"),
		remind: date("remind"),
		replaces: uuid("replaces")
			.references((): AnyPgColumn => vendorRecords.id)
			.unique(),
		...author(),
	},
	(t) => [
		index("vendor_record_vendor").on(t.vendorId, t.effective),
		index("vendor_record_bid").on(t.bidId),
		check(
			"vendor_record_dates",
			sql`
 (${t.expires} is null or ${t.expires}>=${t.effective}) and (${t.remind} is null or (${t.expires} is not null and ${t.remind}<${t.expires})) and (${t.kind}<>'service' or ${t.expires} is null)`,
		),
	],
);
export const vendorRecordFiles = pgTable("vendor_record_file", {
	id: id(),
	recordId: uuid("record_id")
		.notNull()
		.unique()
		.references(() => vendorRecords.id),
	storageKey: text("storage_key").notNull().unique(),
	digest: text("digest").notNull(),
	bytes: integer("bytes").notNull(),
	name: text("name").notNull(),
});
export const vendorReminders = pgTable(
	"vendor_reminder",
	{
		id: id(),
		contractId: uuid("contract_id").references(() => vendorContracts.id),
		recordId: uuid("record_id").references(() => vendorRecords.id),
		kind: text("kind").notNull(),
		recipientId: text("recipient_id")
			.notNull()
			.references(() => user.id),
		createdAt: created(),
	},
	(t) => [
		uniqueIndex("vendor_contract_reminder").on(
			t.contractId,
			t.kind,
			t.recipientId,
		),
		uniqueIndex("vendor_record_reminder").on(t.recordId, t.kind, t.recipientId),
		check(
			"vendor_due_item",
			sql`num_nonnulls(${t.contractId},${t.recordId})=1`,
		),
	],
);
