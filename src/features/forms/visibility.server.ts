import { sql } from "drizzle-orm";
import { type Actor, can, verified } from "../access/access-sql.server";
import { digest } from "./notice.server";
import { formNotices as notices, submissions as s } from "./schema";
export const personal = (actor: Actor) =>
	actor.officeId
		? sql`(${s.userId}=${actor.userId} and ${s.originOfficeId}=${actor.officeId} and ${can(actor, "forms.submit")})`
		: sql`(${s.userId}=${actor.userId} and ${s.originOfficeId} is null and ${verified(actor)})`;
export const reviewer = (
	actor: Actor,
) => sql<boolean>`(${can(actor, "forms.review")} and (
 (${s.reviewerId}=${actor.userId} and ${!actor.officeId}) or
 (${s.mailboxId} is not null and ${can(actor, "mailbox.view", { mailboxId: s.mailboxId })})))`;
export const visible = (actor: Actor) =>
	sql`(${personal(actor)} or ${reviewer(actor)})`;
export const link = (
	token: string,
) => sql`(${s.userId} is null and exists(select 1 from ${notices} where ${notices.followupDigest}=${digest(token)}
 and ${notices.submissionId}=${s.id} and ${notices.version}=${s.version} and ${notices.expiresAt}>statement_timestamp()))`;
