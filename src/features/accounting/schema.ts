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
	documentVersions,
	offices,
	people,
	properties,
	user,
	vendors,
} from "../../db/schema";
import type { EntryInput, EntryKind, LineInput } from "./journal";
import {
	type accountKinds,
	type fundKinds,
	type Purpose,
	purposeKeys,
} from "./setup";

function chartFields() {
	return {
		id: uuid("id").primaryKey().defaultRandom(),
		code: text("code").notNull().unique(),
		name: text("name").notNull(),
		active: boolean("active").notNull().default(true),
		revision: integer("revision").notNull().default(1),
	};
}

export const ledgerAccounts = pgTable(
	"ledger_account",
	{
		...chartFields(),
		kind: text("kind").$type<keyof typeof accountKinds>().notNull(),
	},
	(t) => [
		check(
			"ledger_account_kind",
			sql`${t.kind} in ('asset','liability','equity','income','expense')`,
		),
	],
);

export const funds = pgTable(
	"fund",
	{
		...chartFields(),
		kind: text("kind").$type<keyof typeof fundKinds>().notNull(),
	},
	(t) => [
		check("fund_kind", sql`${t.kind} in ('operating','reserve','restricted')`),
	],
);

export const postingMappings = pgTable(
	"posting_mapping",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		fundId: uuid("fund_id")
			.notNull()
			.references(() => funds.id),
		purpose: text("purpose").$type<Purpose>().notNull(),
		accountId: uuid("account_id").references(() => ledgerAccounts.id),
		revision: integer("revision").notNull().default(1),
	},
	(t) => [
		uniqueIndex("posting_mapping_fund_purpose").on(t.fundId, t.purpose),
		index("posting_mapping_account").on(t.accountId),
		check(
			"posting_mapping_purpose",
			sql`${t.purpose} in (${sql.join(
				purposeKeys.map((key) => sql.raw(`'${key}'`)),
				sql`,`,
			)})`,
		),
	],
);

export const fiscalPeriods = pgTable(
	"fiscal_period",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		startsOn: date("starts_on").notNull(),
		endsOn: date("ends_on").notNull(),
		yearEnd: date("year_end").notNull(),
		locked: boolean("locked").notNull().default(false),
	},
	(t) => [
		uniqueIndex("fiscal_period_start").on(t.startsOn),
		check(
			"fiscal_period_range",
			sql`${t.startsOn} <= ${t.endsOn} and ${t.endsOn} <= ${t.yearEnd}`,
		),
	],
);

export const journalEntries = pgTable(
	"journal_entry",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		sourceType: text("source_type").notNull(),
		sourceId: text("source_id").notNull(),
		lineCount: integer("line_count").notNull(),
		fingerprint: text("fingerprint").notNull(),
		kind: text("kind").$type<EntryKind>().notNull(),
		currency: text("currency").$type<"USD">().notNull(),
		periodId: uuid("period_id")
			.notNull()
			.references(() => fiscalPeriods.id),
		accountingDate: date("accounting_date").notNull(),
		serviceDate: date("service_date"),
		paymentDate: date("payment_date"),
		importDate: date("import_date"),
		reference: text("reference").notNull(),
		memo: text("memo"),
		evidenceVersionId: uuid("evidence_version_id").references(
			() => documentVersions.id,
		),
		reversalOf: uuid("reversal_of").references(
			(): AnyPgColumn => journalEntries.id,
		),
		recurringFrom: uuid("recurring_from").references(
			(): AnyPgColumn => journalEntries.id,
		),
		frequency: text("frequency").$type<NonNullable<EntryInput["frequency"]>>(),
		// Nobody, for an entry that the application recorded from a bank line.
		actorId: text("actor_id").references(() => user.id),
		officeId: uuid("office_id").references(() => offices.id),
		postedAt: timestamp("posted_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(t) => [
		uniqueIndex("journal_source").on(t.sourceType, t.sourceId),
		uniqueIndex("journal_reversal").on(t.reversalOf),
		uniqueIndex("journal_occurrence").on(t.recurringFrom, t.accountingDate),
		index("journal_period").on(t.periodId),
		index("journal_date").on(t.accountingDate, t.id),
		index("journal_actor").on(t.actorId),
		index("journal_office").on(t.officeId),
		index("journal_evidence").on(t.evidenceVersionId),
		check("journal_line_count", sql`${t.lineCount} between 2 and 500`),
		check(
			"journal_author",
			sql`${t.actorId} is not null or ${t.sourceType} = 'bank-line'`,
		),
		check("journal_usd", sql`${t.currency} = 'USD'`),
		check(
			"journal_reversal_kind",
			sql`(${t.kind} = 'reversal') = (${t.reversalOf} is not null)`,
		),
		check(
			"journal_frequency",
			sql`(${t.kind} = 'recurring') = (${t.frequency} is not null)`,
		),
	],
);

export const journalLines = pgTable(
	"journal_line",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		entryId: uuid("entry_id")
			.notNull()
			.references(() => journalEntries.id),
		position: integer("position").notNull(),
		fundId: uuid("fund_id")
			.notNull()
			.references(() => funds.id),
		fundCode: text("fund_code").notNull(),
		fundName: text("fund_name").notNull(),
		accountId: uuid("account_id")
			.notNull()
			.references(() => ledgerAccounts.id),
		accountCode: text("account_code").notNull(),
		accountName: text("account_name").notNull(),
		purpose: text("purpose").$type<Purpose>(),
		side: text("side").$type<LineInput["side"]>().notNull(),
		cents: bigint("cents", { mode: "number" }).notNull(),
		propertyId: uuid("property_id").references(() => properties.id),
		payerId: uuid("payer_id").references(() => people.id),
		vendorId: uuid("vendor_id").references(() => vendors.id),
		memo: text("memo"),
	},
	(t) => [
		uniqueIndex("journal_line_position").on(t.entryId, t.position),
		index("journal_line_fund").on(t.fundId, t.accountId),
		index("journal_line_account").on(t.accountId),
		index("journal_line_receivable").on(t.propertyId, t.payerId),
		index("journal_line_payer").on(t.payerId),
		index("journal_line_vendor").on(t.vendorId),
		check("journal_side", sql`${t.side} in ('debit','credit')`),
		check("journal_cents", sql`${t.cents} between 1 and 9007199254740991`),
	],
);
