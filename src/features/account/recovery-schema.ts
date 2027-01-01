import { sql } from "drizzle-orm";
import {
	check,
	index,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { accessGrants, documentVersions, user } from "#/db/schema";

const time = (name: string) =>
	timestamp(name, { withTimezone: true, precision: 3 });
export const recoveries = pgTable(
	"account_recovery",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		targetId: text("target_id")
			.notNull()
			.references(() => user.id),
		custodianId: text("custodian_id")
			.notNull()
			.references(() => user.id),
		grantId: uuid("grant_id")
			.notNull()
			.references(() => accessGrants.id),
		evidenceId: uuid("evidence_id")
			.notNull()
			.references(() => documentVersions.id),
		factorId: text("factor_id").notNull(),
		addressDigest: text("address_digest").notNull(),
		tokenDigest: text("token_digest").notNull().unique(),
		approvedAt: time("approved_at").notNull().defaultNow(),
		expiresAt: time("expires_at").notNull(),
		cancelledAt: time("cancelled_at"),
		completedAt: time("completed_at"),
	},
	(t) => [
		index("recovery_grant").on(t.grantId),
		index("recovery_target").on(t.targetId),
		index("recovery_custodian").on(t.custodianId),
		index("recovery_evidence").on(t.evidenceId),
		check(
			"recovery_separation",
			sql`${t.targetId}<>${t.custodianId} and ${t.expiresAt}>${t.approvedAt} and (${t.completedAt} is null or ${t.cancelledAt} is null)`,
		),
	],
);

// An administrator asked to move an account to another address. Nothing
// changes until somebody who receives mail there confirms it.
export const addressChanges = pgTable(
	"account_address_change",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id),
		previous: text("previous").notNull(),
		email: text("email").notNull(),
		reason: text("reason").notNull(),
		tokenDigest: text("token_digest").notNull().unique(),
		requestedBy: text("requested_by")
			.notNull()
			.references(() => user.id),
		requestedAt: time("requested_at").notNull().defaultNow(),
		expiresAt: time("expires_at").notNull(),
		cancelledAt: time("cancelled_at"),
		confirmedAt: time("confirmed_at"),
	},
	(t) => [
		uniqueIndex("address_change_open")
			.on(t.userId)
			.where(sql`${t.cancelledAt} is null and ${t.confirmedAt} is null`),
		check(
			"address_change_outcome",
			sql`${t.requestedBy}<>${t.userId} and (${t.cancelledAt} is null or ${t.confirmedAt} is null)`,
		),
	],
);
