import { and, eq, gt, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod";
import { association } from "#/db/schema";
import { plusDays } from "#/features/payments/model";
import { today } from "#/features/properties/access.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { defineJob } from "#/integrations/jobs/types";
import { PublicError } from "#/lib/public-error";
import { type FiscalEnd, fiscalYear, missingYear, yearFrom } from "./fiscal";
import { fiscalPeriods } from "./schema";

type Database = NodePgDatabase<typeof import("#/db/schema")>;
type Tx = Pick<Database, "select" | "insert">;
// How long before it starts the next year is there.
const ahead = 60;
// No association has records from before this.
const earliest = "1950-01-01";

/**
 * Adds the fiscal years that hold these dates, where there is none. The caller
 * has checked what the person may do: a year holds nothing until somebody posts
 * in it. Two at a time are safe, because the database refuses ranges that
 * overlap and this leaves a refused one out.
 */
export async function ensureYears(tx: Tx, dates: readonly string[]) {
	const [settings] = await tx
		.select({
			month: association.fiscalEndMonth,
			day: association.fiscalEndDay,
			today: sql<string>`${today}::text`,
		})
		.from(association);
	if (!settings) return [];
	const limit = yearFrom(
		fiscalYear(settings.today, settings).endsOn,
		1,
		settings,
	);
	const wanted = [...new Set(dates)].sort();
	const outside = wanted.find((date) => date < earliest || date > limit);
	if (outside)
		throw new PublicError(
			`There is no fiscal year for ${outside}. Choose a date up to ${limit}.`,
		);
	const existing = await tx
		.select({
			startsOn: fiscalPeriods.startsOn,
			endsOn: fiscalPeriods.endsOn,
		})
		.from(fiscalPeriods);
	const added: (typeof fiscalPeriods.$inferSelect)[] = [];
	for (const date of wanted) {
		const range = missingYear(date, settings, existing);
		if (!range) continue;
		const [row] = await tx
			.insert(fiscalPeriods)
			.values(range)
			.onConflictDoNothing()
			.returning();
		existing.push(range);
		if (!row) continue;
		added.push(row);
		await appendAuditEvent(tx, {
			actor: createAuditActor("system"),
			subject: createAuditSubject("period", row.id),
			action: "accounting.period.create",
			outcome: "success",
			metadata: {
				startsOn: row.startsOn,
				endsOn: row.endsOn,
				yearEnd: row.yearEnd,
			},
		});
	}
	return added;
}

/** The year of today, and the next one from two months before it starts. */
export async function currentYears(tx: Tx) {
	const [now] = await tx
		.select({ today: sql<string>`${today}::text` })
		.from(association);
	return now ? ensureYears(tx, [now.today, plusDays(now.today, ahead)]) : [];
}

/**
 * Years that start after today and hold nothing make room for another start of
 * the year. Call it under the lock of the association row.
 */
export const dropUnusedYears = (tx: Pick<Database, "delete">) =>
	tx
		.delete(fiscalPeriods)
		.where(
			and(
				eq(fiscalPeriods.locked, false),
				gt(fiscalPeriods.startsOn, today),
				sql`not exists(select 1 from journal_entry e where e.period_id=${fiscalPeriods.id})`,
				sql`not exists(select 1 from budget_revision b where b.year_end=${fiscalPeriods.yearEnd})`,
			),
		);

export type { FiscalEnd };

export const fiscalYears = defineJob({
	payload: z.strictObject({}),
	queue: {
		deleteAfterSeconds: 86400,
		expireInSeconds: 60,
		retryDelay: 60,
		retryLimit: 3,
	},
	async handler() {
		const { db } = await import("#/db");
		const added = await db.transaction(currentYears);
		return { added: added.length };
	},
});
