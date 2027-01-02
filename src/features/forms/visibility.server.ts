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
// Columns go by the name of their table, because Drizzle drops it where a query
// selects from one table alone.
/** The board recorded this closing itself. Nobody sent a form. */
export const recorded = sql<boolean>`exists(select 1 from home_closing known where known.submission_id=form_submission.id and known.recorded_by is not null)`;
/** A closing that needs no review: it was called off, or the board's own one ended. */
export const ended = sql<boolean>`exists(select 1 from home_closing known where known.submission_id=form_submission.id and (known.outcome='off' or (known.outcome='closed' and known.recorded_by is not null)))`;
export const submissionTitle = sql<string>`case when ${recorded} then 'Home closing' else (select form.title from publication form where form.id=form_submission.revision_id) end`;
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
