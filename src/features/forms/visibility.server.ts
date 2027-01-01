import { sql } from "drizzle-orm";
import {
	type Actor,
	can,
	inOffice,
	verified,
	within,
} from "../access/access-sql.server";
import type { publications } from "../site/schema";
import { digest } from "./notice.server";
import { formNotices as notices, submissions as s } from "./schema";
export const personal = (actor: Actor) =>
	actor.officeId
		? sql`(${s.userId}=${actor.userId} and ${inOffice(actor, s.originOfficeId)} and ${can(actor, "forms.submit")})`
		: sql`(${s.userId}=${actor.userId} and ${s.originOfficeId} is null and ${verified(actor)})`;
// Who receives what has this route. The table is a form, for what waits behind
// it, or a submission, which keeps its own route.
export const receives = (
	actor: Actor,
	t: typeof s | typeof publications,
) => sql<boolean>`(${can(actor, "forms.review")} and (${t.routeEveryone} or
 (${t.reviewerId}=${actor.userId} and ${!actor.officeId}) or
 ${within(actor, "forms.review", t.routeOfficeId)} or
 (${t.mailboxId} is not null and ${can(actor, "mailbox.view", { mailboxId: t.mailboxId })})))`;
export const reviewer = (actor: Actor) => receives(actor, s);
export const visible = (actor: Actor) =>
	sql`(${personal(actor)} or ${reviewer(actor)})`;
export const link = (
	token: string,
) => sql`(${s.userId} is null and exists(select 1 from ${notices} where ${notices.followupDigest}=${digest(token)}
 and ${notices.submissionId}=${s.id} and ${notices.version}=${s.version} and ${notices.expiresAt}>statement_timestamp()))`;
