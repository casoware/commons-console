import { sql } from "drizzle-orm";
import {
	check,
	date,
	index,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { documentVersions, offices, user } from "../../db/schema";
import { bankAccounts, statementImports } from "../accounting/finance-schema";
import type {
	Reconciled,
	Reconciliation,
	Report,
	StatementInput,
	Totals,
} from "./model";

const at = (name: string) => timestamp(name, { withTimezone: true });
const version = () => ({
	id: uuid("id").primaryKey(),
	startsOn: date("starts_on").notNull(),
	endsOn: date("ends_on").notNull(),
	digest: text("digest").notNull(),
	actorId: text("actor_id")
		.notNull()
		.references(() => user.id),
	officeId: uuid("office_id").references(() => offices.id),
	createdAt: at("created_at").defaultNow().notNull(),
	reopenedAt: at("reopened_at"),
	reopenedBy: text("reopened_by").references(() => user.id),
	reason: text("reason"),
});
export const reconciliations = pgTable(
	"bank_reconciliation",
	{
		...version(),
		bankId: uuid("bank_id")
			.notNull()
			.references(() => bankAccounts.id),
		// The imported file and the bank's own statement, when there are any.
		importId: uuid("import_id").references(() => statementImports.id),
		evidenceId: uuid("evidence_id").references(() => documentVersions.id),
		// Set when imported ledger history was settled at a bank balance without
		// the bank's own lines: why the officer accepted it.
		basis: text("basis"),
		statement: jsonb("statement").$type<Reconciliation>().notNull(),
		snapshot: jsonb("snapshot").$type<Reconciled>().notNull(),
	},
	(t) => [
		index("reconciled_bank").on(t.bankId, t.endsOn),
		index("reconciled_statement").on(t.importId),
		index("reconciled_evidence").on(t.evidenceId),
		check("reconciled_range", sql`${t.startsOn}<=${t.endsOn}`),
	],
);
// A reconciliation somebody has started. One for each account, so that the work
// of an evening is still there the next day. It counts for nothing.
export const reconciliationDrafts = pgTable("reconciliation_draft", {
	bankId: uuid("bank_id")
		.primaryKey()
		.references(() => bankAccounts.id),
	statement: jsonb("statement").$type<StatementInput>().notNull(),
	actorId: text("actor_id")
		.notNull()
		.references(() => user.id),
	updatedAt: at("updated_at").defaultNow().notNull(),
});
export const closings = pgTable(
	"financial_close",
	{
		...version(),
		kind: text("kind").$type<"month" | "year">().notNull(),
		snapshot: jsonb("snapshot").$type<Report>().notNull(),
		summary: jsonb("summary").$type<Totals>().notNull(),
		approvedAt: at("approved_at"),
		approvedBy: text("approved_by").references(() => user.id),
		publishedAt: at("published_at"),
		publishedBy: text("published_by").references(() => user.id),
		withdrawnAt: at("withdrawn_at"),
	},
	(t) => [
		uniqueIndex("active_close")
			.on(t.kind, t.endsOn)
			.where(sql`${t.reopenedAt} is null`),
		check(
			"financial_period",
			sql`${t.kind} in ('month','year') and ${t.startsOn}<=${t.endsOn} and (${t.publishedAt} is null or ${t.approvedAt} is not null)`,
		),
	],
);
