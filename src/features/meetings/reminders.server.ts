import { sql } from "drizzle-orm";
import { publicSiteEnabled } from "#/features/access/access-sql.server";
import { type Database, today } from "#/features/properties/access.server";
import { createNotification } from "#/integrations/notifications/notifications.server";

// Resolve current account and office holders at reminder time. Only a generic
// prompt leaves the calendar. Details require a new session and audience check.
export async function reminders(db: Database) {
	return db.transaction(async (tx) => {
		const due = await tx.execute<{ recipient_id: string }>(sql`
 with current_grants as (
 select * from access_grant where revoked_at is null and starts_at<=now() and (ends_at is null or ends_at>now())
 ), viewers as (
 select g.*,coalesce(g.user_id,t.user_id) as viewer from current_grants g
 left join office_term t on t.office_id=g.office_id and t.revoked_at is null and t.starts_at<=now() and t.ends_at>now()
 where g.action='meetings.view' and g.mailbox_id is null
 union all
 select g.*,d.user_id as viewer from current_grants g join delegation d on d.grant_id=g.id
 join office_term t on t.id=d.term_id and t.office_id=g.office_id and t.revoked_at is null and t.starts_at<=now() and t.ends_at>now()
 where g.action='meetings.view' and d.revoked_at is null and d.starts_at<=now() and d.ends_at>now()
 )
 insert into meeting_reminder(meeting_id,revision,recipient_id)
 select distinct m.id,m.revision,g.viewer from meeting m cross join viewers g
 join "user" u on u.id=g.viewer and u.email_verified and u.two_factor_enabled
 where m.approved_at is not null and m.cancelled_at is null and m.remind_at<=now() and m.starts_at>now()
 and ((m.audience='public' and ${publicSiteEnabled()}) or
 (m.audience in ('officer','board','committee') and g.role=m.audience and g.property_id is null) or
 (m.audience='members' and g.role in ('resident','owner') and exists(
 select 1 from home_invitation i join current_grants h on h.id=i.grant_id and h.action='home.view' and h.user_id=i.user_id
 join property_relationship l on l.id=i.relationship_id join property p on p.id=l.property_id and p.status='active'
 where i.user_id=g.viewer and i.approved_at is not null and i.revoked_at is null and h.property_id=p.id::text and h.property_id=g.property_id
 and l.starts_on<=${today} and (l.ends_on is null or l.ends_on>${today}))))
 on conflict do nothing returning recipient_id`);
		for (const row of due.rows)
			await createNotification(tx, {
				recipientId: row.recipient_id,
				type: "meeting.reminder",
				title: "Meeting reminder",
				body: "Open Meetings to review the calendar.",
			});
		return due.rows.length;
	});
}
