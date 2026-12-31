import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	date,
	index,
	integer,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";
import { user } from "#/db/schema";
import { areas } from "./model";

const instant = (key: string) =>
	timestamp(key, { withTimezone: true, precision: 3 });
const who = (key: string) =>
	text(key)
		.notNull()
		.references(() => user.id);
const provenance = () => ({
	id: uuid("id").primaryKey().defaultRandom(),
	createdAt: instant("created_at").notNull().defaultNow(),
	createdBy: who("created_by"),
});
export const operationalJobs = pgTable("job_health", {
	name: text("name").primaryKey(),
	succeededAt: instant("succeeded_at"),
	failedAt: instant("failed_at"),
	failures: integer("failures").notNull().default(0),
});
export const recoveryContacts = pgTable(
	"recovery_contact",
	{
		...provenance(),
		area: text("area", { enum: areas }).notNull(),
		userId: who("user_id"),
	},
	(t) => [
		index("contact_coverage").on(t.area, t.createdAt),
		index("contact_person").on(t.userId),
	],
);
export const backupReports = pgTable(
	"backup_report",
	{
		...provenance(),
		kind: text("kind", { enum: ["backup", "restore"] }).notNull(),
		at: instant("at").notNull(),
		verified: boolean("verified").notNull(),
		nextDue: date("next_due"),
		manifest: text("manifest"),
	},
	(t) => [
		index("report_latest").on(t.kind, t.at),
		check(
			"backup_manifest",
			sql`not ${t.verified} or (${t.nextDue} is not null and ${t.manifest} is not null and ${t.manifest} ~ '^[a-f0-9]{64}$')`,
		),
	],
);
