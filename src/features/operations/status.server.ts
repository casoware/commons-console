import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import {
	mailboxes as boxes,
	bankFeed as feed,
	accessGrants as grants,
	mailAttempts,
	merchantSettings,
	noticeDeliveries,
	processorEvents,
	user,
} from "#/db/schema";
import { env } from "#/env";
import { resolveEmailConfig } from "#/integrations/email/config.server";
import { applicationQueues } from "#/integrations/jobs/registry";
import { type Actor, active, can } from "../access/access-sql.server";
import { merchantId } from "../payments/direct.server";
import { type Database, ensure, today } from "../properties/access.server";
import { change } from "./model";
import {
	recoveryContacts as contacts,
	operationalJobs as jobs,
	backupReports as reports,
} from "./schema";

const manage = (a: Actor) => can(a, "operations.manage");
const authorized = (a: Actor) => or(manage(a), can(a, "operations.view"));
const ready = and(
	eq(user.emailVerified, true),
	eq(user.twoFactorEnabled, true),
);
const custodian = and(
	ready,
	eq(grants.action, "account.recover"),
	active(grants),
);
function smtp() {
	try {
		resolveEmailConfig();
		return "Configured";
	} catch {
		return "Not configured";
	}
}
export async function status(db: Database, a: Actor) {
	const rights = authorized(a);
	const [access] = await db
		.select({ manage: manage(a), today })
		.from(sql`(values(1)) as permissions`)
		.where(rights);
	ensure(access);
	const events = await db
		.select()
		.from(jobs)
		.where(and(rights, inArray(jobs.name, [...applicationQueues])));
	const accounts = await db
		.select({ id: user.id, name: user.name, email: user.email })
		.from(user)
		.where(and(manage(a), ready))
		.orderBy(user.name);
	const custodians = await db
		.select({ name: user.name, email: user.email, until: grants.endsAt })
		.from(grants)
		.innerJoin(user, eq(grants.userId, user.id))
		.where(and(rights, custodian))
		.orderBy(user.name);
	const assignments = await db
		.selectDistinctOn([contacts.area], {
			area: contacts.area,
			name: user.name,
			email: user.email,
			current: sql<boolean>`${user.emailVerified} and ${user.twoFactorEnabled}`,
			assignedAt: contacts.createdAt,
		})
		.from(contacts)
		.innerJoin(user, eq(contacts.userId, user.id))
		.where(rights)
		.orderBy(contacts.area, desc(contacts.createdAt));
	const log = await db
		.select({
			id: reports.id,
			kind: reports.kind,
			at: reports.at,
			verified: reports.verified,
			nextDue: reports.nextDue,
			manifest: reports.manifest,
			name: user.name,
		})
		.from(reports)
		.innerJoin(user, eq(reports.createdBy, user.id))
		.where(rights)
		.orderBy(desc(reports.at), desc(reports.createdAt));
	const [bank] = await db
		.select({
			enabled: feed.daily,
			at: feed.syncedAt,
			failure: feed.failure,
			stale: sql<boolean>`${feed.syncedAt} is null or ${feed.through} is null or least(${feed.syncedAt},${feed.through})<now()-interval '48 hours'`,
		})
		.from(feed)
		.where(rights);
	const [mail] = await db
		.select({
			configured: sql<number>`count(*) filter(where ${boxes.autoSync})::int`,
			stale: sql<number>`count(*) filter(where ${boxes.autoSync} and (${boxes.lastSync} is null or ${boxes.lastSync}<now()-interval '15 minutes'))::int`,
			failed: sql<number>`count(*) filter(where ${boxes.autoSync} and ${boxes.syncState}='failed')::int`,
			oldest: sql<
				string | null
			>`min(${boxes.lastSync}) filter(where ${boxes.autoSync})`,
		})
		.from(boxes)
		.where(rights);
	const [outbound] = await db
		.select({ uncertain: sql<number>`count(*)::int` })
		.from(mailAttempts)
		.where(
			and(rights, inArray(mailAttempts.outcome, ["uncertain", "partial"])),
		);
	const [issues] = await db
		.select({ held: sql<number>`count(*)::int` })
		.from(noticeDeliveries)
		.where(
			and(
				rights,
				inArray(noticeDeliveries.status, ["held", "failed", "uncertain"]),
			),
		);
	const merchant = merchantId();
	const [payment] = await db
		.select({
			enabled: sql<boolean>`${merchantSettings.merchant}=${merchant ?? ""} and ((${merchantSettings.settings}->>'card')::boolean or (${merchantSettings.settings}->>'us_bank_account')::boolean)`,
		})
		.from(merchantSettings)
		.where(rights)
		.orderBy(desc(merchantSettings.revision))
		.limit(1);
	const [processor] = await db
		.select({
			last: sql<string | null>`max(${processorEvents.processedAt})`,
			pending: sql<number>`count(*) filter(where ${processorEvents.processedAt} is null)::int`,
		})
		.from(processorEvents)
		.where(and(rights, eq(processorEvents.merchant, merchant ?? "")));
	return {
		...access,
		custodians,
		assignments,
		accounts,
		log,
		jobs: applicationQueues.map((name) => ({
			name,
			health: events.find((x) => x.name === name),
		})),
		bank: !bank ? null : bank,
		mail,
		uncertain: outbound.uncertain,
		held: issues.held,
		payment:
			merchant && payment?.enabled
				? { ...processor, mode: merchant.split("/")[1] }
				: null,
		smtp: smtp(),
		google: !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
		facebook: !!(env.FACEBOOK_CLIENT_ID && env.FACEBOOK_CLIENT_SECRET),
	};
}
export async function save(db: Database, a: Actor, raw: unknown) {
	const x = change.parse(raw);
	return db.transaction(async (tx) => {
		const createdBy = a.userId;
		if (x.action === "assign") {
			const [holder] = await tx
				.select({ id: user.id })
				.from(user)
				.where(and(manage(a), ready, eq(user.id, x.userId)));
			ensure(holder);
			await tx
				.insert(contacts)
				.values({ area: x.area, userId: x.userId, createdBy });
		} else {
			const [access] = await tx
				.select({ today })
				.from(sql`(values(1)) as permissions`)
				.where(
					and(manage(a), sql`${x.at}::timestamptz<=statement_timestamp()`),
				);
			ensure(access && (!x.verified || (x.manifest && x.nextDue)));
			await tx.insert(reports).values({
				createdBy,
				kind: x.kind,
				verified: x.verified,
				at: new Date(x.at),
				nextDue: x.nextDue || null,
				manifest: x.manifest || null,
			});
		}
	});
}
