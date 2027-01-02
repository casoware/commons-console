import { sql } from "drizzle-orm";
import { db } from "#/db";
import { association, merchantSettings } from "#/db/schema";
import { type Actor, can } from "#/features/access/access-sql.server";
import { needsRight } from "#/features/access/rights";
import { type PostingEvent, postingEvents } from "./posting";
import { AccountingError } from "./setup.server";

/** The newest entry of each kind in each fund, and whether payments are online. */
export async function readPosting(
	actor: Actor,
	database: Pick<typeof db, "transaction"> = db,
) {
	const view = can(actor, "accounting.view");
	return database.transaction(
		async (tx) => {
			const [found] = await tx
				.select({
					online: sql<boolean>`exists(select 1 from ${merchantSettings})`,
				})
				.from(association)
				.where(view);
			if (!found) throw new AccountingError(needsRight("accounting.view"));
			const wanted = postingEvents.map(
				({ id, source, purpose }: PostingEvent) =>
					sql`(${id}::text,${source}::text,${purpose ?? null}::text)`,
			);
			const { rows } = await tx.execute<{
				event: string;
				fund_id: string;
				entry_id: string;
				reference: string;
			}>(sql`
 select w.event,f.id as fund_id,e.id as entry_id,e.reference
 from (values ${sql.join(wanted, sql`,`)}) w(event,source,purpose) cross join fund f
 cross join lateral (select e.id,e.reference from journal_entry e where e.source_type=w.source
 and exists(select 1 from journal_line l where l.entry_id=e.id and l.fund_id=f.id and (w.purpose is null or l.purpose=w.purpose))
 order by e.accounting_date desc,e.posted_at desc limit 1) e where ${view}`);
			return {
				online: found.online,
				examples: rows.map((row) => ({
					event: row.event,
					fundId: row.fund_id,
					entryId: row.entry_id,
					reference: row.reference,
				})),
			};
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}
