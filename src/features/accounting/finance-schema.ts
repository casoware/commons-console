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
import { funds, journalEntries, journalLines, ledgerAccounts } from "./schema";
import type {
	ExceptionReason,
	FeedFailure,
	FeedNotice,
	FeedRequest,
} from "./simplefin";
import type { MonthEnd, RecordKind, StatementMapping } from "./statements";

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
		// What tells this account apart in a bank feed or on a statement.
		institution: text("institution"),
		lastDigits: text("last_digits"),
	},
	(t) => [
		check("bank_kind", sql`${t.kind} in ('checking','savings')`),
		check("bank_last_digits", sql`${t.lastDigits} ~ '^[0-9]{3,4}$'`),
	],
);

// What the bank said an account held, and when. Nothing posts because of it.
export const bankBalances = pgTable(
	"bank_balance",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		bankId: uuid("bank_id")
			.notNull()
			.references(() => bankAccounts.id),
		cents: bigint("cents", { mode: "number" }).notNull(),
		reportedAt: timestamp("reported_at", { withTimezone: true }).notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(t) => [uniqueIndex("bank_balance_reported").on(t.bankId, t.reportedAt)],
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
		// A PDF is evidence for a reconciliation and holds no readable rows.
		format: text("format").$type<"csv" | "ofx" | "feed">().notNull(),
		mapping: jsonb("mapping").$type<StatementMapping>(),
		digest: text("digest").notNull(),
		storageKey: text("storage_key").unique(),
		byteCount: integer("byte_count").notNull(),
		rowCount: integer("row_count").notNull(),
		totalCents: bigint("total_cents", { mode: "number" }).notNull(),
		// What the running balance of a file says at the end of each month.
		monthEnds: jsonb("month_ends").$type<MonthEnd[]>(),
		// And behind its newest row.
		lastBalance: jsonb("last_balance").$type<MonthEnd>(),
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
		// As a file says them, apart from the description.
		checkNumber: text("check_number"),
		reference: text("reference"),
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
		// Only an open line counts toward a statement: no candidate and no
		// resolution, or a candidate confirmed as a separate transaction.
		resolution: text("resolution").$type<
			"distinct" | "duplicate" | "advance" | "excluded"
		>(),
		reason: text("reason"),
		decidedBy: text("decided_by").references(() => user.id),
		decidedAt: timestamp("decided_at", { withTimezone: true }),
	},
	(t) => [
		check(
			"bank_line_excluded",
			sql`${t.resolution}<>'excluded' or ${t.reason} is not null`,
		),
		index("bank_transaction_date").on(t.bankId, t.occurredOn),
		index("bank_transaction_id").on(t.bankId, t.externalId),
		index("bank_candidate").on(t.candidateId),
	],
);

// The register lines that explain a bank line. Releasing keeps the history.
// Positions start at one, so an active row blocks a second posting or match.
// One that the application made by itself has no author, and says why it was sure.
export const bankMatches = pgTable(
	"bank_match",
	{
		...author(),
		actorId: text("actor_id").references(() => user.id),
		automatic: text("automatic"),
		transactionId: uuid("transaction_id")
			.notNull()
			.references(() => bankTransactions.id),
		lineId: uuid("line_id")
			.notNull()
			.references(() => journalLines.id),
		position: integer("position").notNull(),
		recorded: text("recorded").$type<RecordKind>(),
		releasedAt: timestamp("released_at", { withTimezone: true }),
		// A person undid it, so the application leaves the line and the entry to
		// people. Otherwise it ended because an entry was reversed.
		undone: boolean("undone").notNull().default(false),
	},
	(t) => [
		check(
			"bank_match_author",
			sql`(${t.actorId} is null) = (${t.automatic} is not null)`,
		),
		uniqueIndex("bank_match_line")
			.on(t.lineId)
			.where(sql`${t.releasedAt} is null`),
		uniqueIndex("bank_match_transaction")
			.on(t.transactionId, t.position)
			.where(sql`${t.releasedAt} is null`),
		index("bank_match_history").on(t.transactionId),
		check(
			"bank_match_position",
			sql`${t.position}>0 and (${t.recorded} is null or ${t.position}=1)`,
		),
		check(
			"bank_match_recorded",
			sql`${t.recorded} in ('fee','interest','transfer','other')`,
		),
	],
);

// What a payment processor kept from a deposit: the register line of the deposit
// and the entry that holds the expense. Both can be one entry. The expense is in
// the journal. This only says which deposit it belongs to, and never changes.
export const processorFees = pgTable(
	"processor_fee",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		lineId: uuid("line_id")
			.notNull()
			.references(() => journalLines.id),
		entryId: uuid("entry_id")
			.notNull()
			.references(() => journalEntries.id),
		cents: bigint("cents", { mode: "number" }).notNull(),
	},
	(t) => [
		uniqueIndex("processor_fee_line").on(t.lineId, t.entryId),
		index("processor_fee_entry").on(t.entryId),
		check(
			"processor_fee_cents",
			sql`${t.cents} between 1 and 9007199254740991`,
		),
	],
);

// What a treasurer wants to happen with lines of a wording. It fills in the
// suggestion for a new line, and records it if the treasurer said so.
export const bankRules = pgTable(
	"bank_rule",
	{
		...author(),
		// One account, or every account.
		bankId: uuid("bank_id").references(() => bankAccounts.id),
		wording: text("wording").notNull(),
		direction: text("direction").$type<"in" | "out">().notNull(),
		accountId: uuid("account_id")
			.notNull()
			.references(() => ledgerAccounts.id),
		fundId: uuid("fund_id")
			.notNull()
			.references(() => funds.id),
		automatic: boolean("automatic").notNull().default(false),
		retiredAt: timestamp("retired_at", { withTimezone: true }),
	},
	(t) => [
		index("bank_rule_bank").on(t.bankId),
		index("bank_rule_account").on(t.accountId),
		index("bank_rule_fund").on(t.fundId),
		check("bank_rule_direction", sql`${t.direction} in ('in','out')`),
		check("bank_rule_wording", sql`length(${t.wording}) between 3 and 200`),
	],
);

// Whether the application matches by itself, and when it last did. It does until
// somebody turns it off, so there may be no row.
export const bankMatching = pgTable(
	"bank_matching",
	{
		singleton: boolean("singleton").primaryKey().default(true),
		active: boolean("active").notNull().default(true),
		ranAt: timestamp("ran_at", { withTimezone: true }),
		// The day it was first turned on. Earlier lines are matched, and never
		// recorded: imported history may hold them in a way that no search pairs.
		recordsFrom: date("records_from"),
		// What the last run saw. Nothing is looked at again until it differs.
		seen: text("seen"),
	},
	(t) => [check("bank_matching_singleton", sql`${t.singleton}`)],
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

// A line of the feed or a file that could not become a bank line, as the bank
// wrote it. It counts for nothing. A later sync that can use the line removes it.
export const feedExceptions = pgTable(
	"bank_feed_exception",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		bankId: uuid("bank_id")
			.notNull()
			.references(() => bankAccounts.id),
		// The bank's ID of the line, or a digest of a line without one.
		lineKey: text("line_key").notNull(),
		reason: text("reason").$type<ExceptionReason>().notNull(),
		occurredOn: date("occurred_on"),
		amount: text("amount").notNull(),
		description: text("description").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		reviewedBy: text("reviewed_by").references(() => user.id),
		reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
	},
	(t) => [uniqueIndex("bank_feed_exception_line").on(t.bankId, t.lineKey)],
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
		// How far each mapped account was read. One that failed stays behind, and
		// the others move on. `through` is the earliest of them.
		progress: jsonb("progress")
			.$type<Record<string, string>>()
			.notNull()
			.default({}),
		failure: text("failure").$type<FeedFailure>(),
		notices: jsonb("notices").$type<FeedNotice[]>().notNull().default([]),
		// The requests of the last day, which the provider limits.
		requests: jsonb("requests").$type<FeedRequest[]>().notNull().default([]),
		leaseId: uuid("lease_id"),
		leasedUntil: timestamp("leased_until", { withTimezone: true }),
	},
	(table) => [check("feed_singleton", sql`${table.singleton}`)],
);
