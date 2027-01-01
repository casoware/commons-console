import { sql } from "drizzle-orm";
import { z } from "zod";
import { defineJob } from "#/integrations/jobs/types";
import { createNotification } from "#/integrations/notifications/notifications.server";
import { inForce } from "../access/access-sql.server";
import { wants } from "../notifications/choices.server";
import { type Database, today } from "../properties/access.server";

export async function remindVendors(database: Database) {
	return database.transaction(async (tx) => {
		// Every run resolves the current office term. No personal recipient or
		// confidential vendor data is saved in a scheduled job.
		const sent = await tx.execute<{ recipient_id: string }>(sql`
 with due as (
 select c.id as contract_id, null::uuid as record_id, b.vendor_id,d.kind
 from vendor_contract c join vendor_bid b on b.id=c.bid_id
 cross join lateral (values ('expiry',c.expires_reminder,c.ends),('renewal',c.renew_reminder,c.renew_by),('cancellation',c.cancel_reminder,c.cancel_by)) d(kind,remind,deadline)
 where d.remind<=${today} and d.deadline>${today}
 union all
 select null,r.id,r.vendor_id,'document' from vendor_record r
 where r.remind<=${today} and r.expires>${today}
 and not exists(select 1 from vendor_record next where next.replaces=r.id and next.effective<=${today})
 ), allowed as (
 select g.office_id,g.action from access_grant g
 where g.role='officer' and g.property_id is null and g.mailbox_id is null and ${inForce("g")}
 )
 insert into vendor_reminder(contract_id,record_id,kind,recipient_id)
 select distinct d.contract_id,d.record_id,d.kind,t.user_id from due d
 join vendor v on v.id=d.vendor_id and v.active
 join office o on o.id=v.responsible_office_id and o.kind='officer'
 join office_term t on t.office_id=o.id and ${inForce("t")}
 join "user" u on u.id=t.user_id and u.email_verified and u.two_factor_enabled
 and ${wants(sql`u.id`, "vendor.reminder", "app")}
 join allowed g on g.office_id=o.id and g.action='vendors.view'
 where d.record_id is null or exists(select 1 from allowed p where p.office_id=o.id and p.action='vendors.private')
 on conflict do nothing returning recipient_id`);
		for (const { recipient_id } of sent.rows)
			await createNotification(tx, {
				recipientId: recipient_id,
				type: "vendor.reminder",
				title: "Vendor deadline approaching",
				body: "Open Vendors and review deadlines under Contracts.",
			});
		return sent.rows.length;
	});
}
export const vendorReminder = defineJob({
	payload: z.strictObject({}),
	queue: {
		expireInSeconds: 90,
		deleteAfterSeconds: 86400,
		retryDelay: 30,
		retryLimit: 1,
	},
	async handler() {
		try {
			const { db } = await import("#/db");
			await remindVendors(db);
			return {};
		} catch {
			throw new Error("Vendor reminders unavailable");
		}
	},
});
