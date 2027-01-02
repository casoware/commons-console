import { and, desc, eq, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import { type Actor, can, canQueued } from "../access/access-sql.server";
import { authorize, lockBilling, type Tx } from "../billing/context.server";
import { requireBilling } from "../billing/model";
import { today } from "../properties/access.server";
import { merchantId } from "./direct.server";
import { attempts, merchantSettings } from "./schema";

// Qualify the outer invoice. In a nested SELECT an unqualified id would refer to the attempt.
export const pending = () =>
	sql<number>`coalesce((select sum(part.cents) from payment_attempt_part part join payment_attempt p on p.id=part.attempt_id where part.invoice_id=invoice.id and p.state in ('reserved','open','processing')),0)`.mapWith(
		Number,
	);
export async function merchantConfig(tx: Tx, allowed: SQL<boolean>) {
	const [row] = await tx
		.select()
		.from(merchantSettings)
		.where(allowed)
		.orderBy(desc(merchantSettings.revision))
		.limit(1);
	return row;
}
export const actorOf = (row: { actorId: string; officeId: string | null }) => ({
	via: "schedule" as const,
	userId: row.actorId,
	officeId: row.officeId ?? undefined,
});
/** The application, acting under a late charge rule. */
export const policyActor = (rule: {
	actorId: string;
	officeId: string | null;
	revision: number;
}) => ({
	via: "policy" as const,
	revision: rule.revision,
	userId: rule.actorId,
	officeId: rule.officeId ?? undefined,
});
export async function officer(tx: Tx, merchant: string) {
	const [row] = await tx
		.select()
		.from(merchantSettings)
		.where(eq(merchantSettings.merchant, merchant))
		.orderBy(desc(merchantSettings.revision))
		.limit(1);
	requireBilling(row && merchant === merchantId());
	const actor = actorOf(row),
		allowed = authorize(actor, "post");
	const settings = await lockBilling(tx, allowed);
	return { actor, allowed, today: settings.today };
}
export function payerAccess(
	actor: Actor | { userId: string },
	relationship: SQLWrapper,
) {
	const scope = { propertyId: sql`h.property_id` };
	const active =
		"sessionId" in actor
			? can(actor, "home.view", scope)
			: canQueued(actor, "home.view", scope);
	return sql<boolean>`exists(select 1 from home_invitation invitation join property_relationship h on h.id=invitation.relationship_id join property lot on h.property_id=lot.id join access_grant permission on permission.id=invitation.grant_id
 where invitation.user_id=${actor.userId} and invitation.approved_at is not null and invitation.revoked_at is null and h.id=${relationship}
 and permission.action='home.view' and permission.user_id=invitation.user_id and permission.property_id=h.property_id::text
 and permission.starts_at<=statement_timestamp() and (permission.ends_at is null or permission.ends_at>statement_timestamp()) and permission.revoked_at is null
 and h.role='owner' and lot.status='active' and h.starts_on<=${today} and (h.ends_on is null or h.ends_on>${today}) and ${active})`;
}
export async function updateAttempt(
	tx: Tx,
	allowed: SQL<boolean>,
	row: typeof attempts.$inferSelect,
	patch: Partial<typeof attempts.$inferInsert>,
) {
	const [saved] = await tx
		.update(attempts)
		.set({ ...patch, revisionToken: row.revisionToken + 1 })
		.where(
			and(
				allowed,
				eq(attempts.id, row.id),
				eq(attempts.revisionToken, row.revisionToken),
			),
		)
		.returning();
	requireBilling(saved, "Payment changed. Refresh the latest status.");
	return saved;
}
