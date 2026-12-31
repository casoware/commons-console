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
import { offices, user } from "../../db/schema";
import { funds, journalLines, ledgerAccounts } from "./schema";
import type { StatementMapping } from "./statements";

function author() {
	return {
		id: uuid("id").primaryKey().defaultRandom(),
		actorId: text("actor_id")
			.notNull()
			.references(() => user.id),
		officeId: uuid("office_id").references(() => offices.id),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	};
}

export const bankAccounts = pgTable(
	"bank_account",
	{
		...author(),
		accountId: uuid("account_id")
			.notNull()
			.unique()
			.references(() => ledgerAccounts.id),
		kind: text("kind").$type<"checking" | "savings">().notNull(),
		zeroOpeningOn: date("zero_opening_on"),
	},
	(t) => [check("bank_kind", sql`${t.kind} in ('checking','savings')`)],
);

export const clearanceEvents = pgTable(
	"clearance_event",
	{
		...author(),
		lineId: uuid("line_id")
			.notNull()
			.references(() => journalLines.id),
		revision: integer("revision").notNull(),
		clearedOn: date("cleared_on"),
	},
	(t) => [uniqueIndex("clearance_revision").on(t.lineId, t.revision)],
);

export const budgetRevisions = pgTable(
	"budget_revision",
	{
		...author(),
		yearEnd: date("year_end").notNull(),
		fundId: uuid("fund_id")
			.notNull()
			.references(() => funds.id),
		accountId: uuid("account_id")
			.notNull()
			.references(() => ledgerAccounts.id),
		revision: integer("revision").notNull(),
		cents: bigint("cents", { mode: "number" }).notNull(),
		reason: text("reason").notNull(),
		copiedFrom: uuid("copied_from").references(
			(): AnyPgColumn => budgetRevisions.id,
		),
	},
	(t) => [
		uniqueIndex("budget_revision_number").on(
			t.yearEnd,
			t.fundId,
			t.accountId,
			t.revision,
		),
		index("budget_fund_account").on(t.fundId, t.accountId),
		index("budget_account").on(t.accountId),
		check("budget_amount", sql`${t.cents} between 0 and 9007199254740991`),
	],
);

export const statementImports = pgTable(
	"statement_import",
	{
		...author(),
		bankId: uuid("bank_id")
			.notNull()
			.references(() => bankAccounts.id),
		format: text("format").$type<"csv" | "ofx" | "feed">().notNull(),
		mapping: jsonb("mapping").$type<StatementMapping>(),
		digest: text("digest").notNull(),
		storageKey: text("storage_key").unique(),
		byteCount: integer("byte_count").notNull(),
		rowCount: integer("row_count").notNull(),
		totalCents: bigint("total_cents", { mode: "number" }).notNull(),
	},
	(t) => [
		uniqueIndex("statement_source").on(t.bankId, t.digest),
		check(
			"statement_private_source",
			sql`(${t.format}='feed')=(${t.storageKey} is null)`,
		),
	],
);

function observation() {
	return {
		occurredOn: date("occurred_on").notNull(),
		cents: bigint("cents", { mode: "number" }).notNull(),
		description: text("description").notNull(),
		externalId: text("external_id"),
		pending: boolean("pending").notNull(),
	};
}

export const bankTransactions = pgTable(
	"bank_transaction",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		bankId: uuid("bank_id")
			.notNull()
			.references(() => bankAccounts.id),
		...observation(),
		candidateId: uuid("candidate_id").references(
			(): AnyPgColumn => bankTransactions.id,
		),
		resolution: text("resolution").$type<
			"distinct" | "duplicate" | "advance"
		>(),
	},
	(t) => [
		index("bank_transaction_date").on(t.bankId, t.occurredOn),
		index("bank_transaction_id").on(t.bankId, t.externalId),
		index("bank_candidate").on(t.candidateId),
	],
);

export const statementRows = pgTable(
	"statement_row",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		importId: uuid("import_id")
			.notNull()
			.references(() => statementImports.id),
		transactionId: uuid("transaction_id")
			.notNull()
			.references(() => bankTransactions.id),
		rowNumber: integer("row_number").notNull(),
		outcome: text("outcome")
			.$type<"new" | "existing" | "advanced" | "review">()
			.notNull(),
		...observation(),
	},
	(t) => [
		uniqueIndex("statement_row_number").on(t.importId, t.rowNumber),
		index("statement_transaction").on(t.transactionId),
	],
);

export const bankFeed = pgTable(
	"bank_feed",
	{
		singleton: boolean("singleton").notNull().unique().default(true),
		...author(),
		encrypted: text("encrypted").notNull(),
		mapped: jsonb("mapped")
			.$type<Record<string, string>>()
			.notNull()
			.default({}),
		daily: boolean("daily").notNull().default(false),
		startedOn: date("started_on").notNull(),
		through: timestamp("through", { withTimezone: true }),
		syncedAt: timestamp("synced_at", { withTimezone: true }),
		failure: text("failure").$type<"reconnect" | "unavailable">(),
		leaseId: uuid("lease_id"),
		leasedUntil: timestamp("leased_until", { withTimezone: true }),
	},
	(table) => [check("feed_singleton", sql`${table.singleton}`)],
);
