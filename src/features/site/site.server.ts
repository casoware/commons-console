import { randomUUID } from "node:crypto";
import {
	textToDocument,
	validateEditorDocument,
} from "@formless63/editor-core";
import { and, desc, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { association, accessGrants as grants, user } from "#/db/schema";
import {
	type Actor,
	assigned,
	can,
	publicSiteEnabled,
	under,
	verified,
} from "#/features/access/access.server";
import { canViewHome } from "#/features/properties/access.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { PublicError } from "#/lib/public-error";
import { shared } from "../forms/review-input";
import {
	resolveReviewers,
	resolveRoute,
	routeOf,
} from "../forms/routing.server";
import { recordOf, referenceOf } from "../references/references.server";
import { edit } from "./input";
import { publications as p } from "./schema";
export type Database = NodePgDatabase<typeof import("#/db/schema")>;
const now = sql<Date>`statement_timestamp()`;
export const managed = (actor: Actor, forms: boolean) =>
	can(actor, forms ? "forms.manage" : "site.publish");
// New revisions supersede old ones only when published and effective. Once
// superseded, an older revision never silently reappears after withdrawal.
export const live = sql<boolean>`(${p.publishedAt} is not null and ${p.withdrawnAt} is null and ${p.reviewedAt} is not null
 and (${p.startsAt} is null or ${p.startsAt}<=${now}) and (${p.endsAt} is null or ${p.endsAt}>${now})
 and not exists(select 1 from publication replacement where replacement.family_id=${p.familyId} and replacement.revision>${p.revision}
 and replacement.published_at is not null and coalesce(replacement.starts_at,replacement.published_at)<=${now}
 and (replacement.withdrawn_at is null or replacement.withdrawn_at>=greatest(replacement.starts_at,replacement.published_at))))`;
export function eligible(actor: Actor | null) {
	const publicPage = sql`(${p.audience}='public' and ${publicSiteEnabled()})`;
	if (!actor) return publicPage;
	return sql`(${publicPage} or (${verified(actor)} and
 (${p.audience}='signed' or exists(select 1 from ${grants} where ${assigned(actor)}
 and ${grants.action}='forms.submit' and ${grants.role}=${p.audience} and ${grants.mailboxId} is null
 and ((${grants.role} in ('board','officer','committee') and ${grants.propertyId} is null)
 or (${grants.role} in ('owner','resident') and ${canViewHome(actor, sql`${grants.propertyId}::uuid`)}))))))`;
}
export function intake(actor: Actor | null, id: string) {
	return and(eq(p.id, id), eq(p.section, "form"), eligible(actor), live);
}
/** The version of this form that the person can fill in now. */
export async function currentForm(
	db: Database,
	actor: Actor | null,
	reference: string,
) {
	const [form] = await db
		.select({ id: p.id })
		.from(p)
		.where(
			and(
				eq(p.familyId, await recordOf(db, reference, "FORM")),
				eq(p.section, "form"),
				eligible(actor),
				live,
			),
		);
	return form?.id;
}
const projection = {
	id: p.id,
	familyId: p.familyId,
	revision: p.revision,
	title: p.title,
	body: p.body,
	email: p.email,
	section: p.section,
	template: p.template,
	startsAt: p.startsAt,
	endsAt: p.endsAt,
	publishedAt: p.publishedAt,
	audience: p.audience,
};
export async function published(db: Database, actor: Actor | null = null) {
	const [identity] = await db
		.select({ name: association.displayName })
		.from(association)
		.where(and(publicSiteEnabled(), isNotNull(association.acceptedAt)));
	const entries = await db
		.select({ ...projection, reference: referenceOf(p.familyId) })
		.from(p)
		.where(
			and(live, eligible(actor), actor ? eq(p.section, "form") : undefined),
		)
		.orderBy(desc(p.publishedAt));
	return { name: identity?.name, entries };
}
export async function workspace(db: Database, actor: Actor, forms: boolean) {
	return db
		.select({
			...projection,
			fields: p.fields,
			fee: p.fee,
			template: p.template,
			notify: p.notify,
			route: routeOf(p),
			reviewedAt: p.reviewedAt,
			withdrawnAt: p.withdrawnAt,
			author: user.name,
			current: live,
		})
		.from(p)
		.innerJoin(user, eq(user.id, p.createdBy))
		.where(
			and(
				managed(actor, forms),
				forms ? eq(p.section, "form") : ne(p.section, "form"),
			),
		)
		.orderBy(desc(p.createdAt));
}
export async function update(
	db: Database,
	actor: Actor,
	forms: boolean,
	value: unknown,
) {
	actor = under(actor, forms ? "forms.manage" : "site.publish");
	const input = edit.parse(value);
	return db.transaction(async (tx) => {
		const permission = managed(actor, forms);
		const id = input.action === "save" ? input.previous : input.id;
		const [previous] = await tx
			.select({
				id: p.id,
				familyId: p.familyId,
				revision: p.revision,
				section: p.section,
				reviewedAt: p.reviewedAt,
				publishedAt: p.publishedAt,
				withdrawnAt: p.withdrawnAt,
				expired: sql<boolean>`${p.endsAt}<=${now}`,
			})
			.from(p)
			.where(
				and(
					permission,
					id ? eq(p.id, id) : sql`false`,
					forms ? eq(p.section, "form") : ne(p.section, "form"),
				),
			)
			.for("update");
		if (id && !previous) throw new PublicError("Revision unavailable");
		let subject: string;
		if (input.action === "save") {
			const { startsAt, endsAt, route, ...content } = input.content;
			if (
				forms !== (content.section === "form") ||
				(previous && previous.section !== content.section)
			)
				throw new PublicError("Invalid section");
			const [granted] = await tx
				.select({ granted: permission })
				.from(sql`(values(1)) as check_access`);
			if (!granted.granted) throw new PublicError("Access unavailable");
			const rich = validateEditorDocument(textToDocument(content.body));
			if (!rich.success || /rich-(resource|task):/i.test(content.body))
				throw new PublicError("Invalid page content");
			const destination = forms
				? await resolveRoute(tx, actor, route ?? "", "forms.manage")
				: {};
			// An office and everyone are told as they are at the time.
			if (shared(route ?? "")) content.notify = [];
			else if (content.notify.length)
				content.notify = await resolveReviewers(
					tx,
					actor,
					route ?? "",
					content.notify,
				);
			const [record] = await tx
				.insert(p)
				.values({
					...content,
					...destination,
					revision: (previous?.revision ?? 0) + 1,
					familyId: previous?.familyId ?? randomUUID(),
					createdBy: actor.userId,
					startsAt: startsAt ? new Date(startsAt) : null,
					endsAt: endsAt ? new Date(endsAt) : null,
				})
				.returning({ id: p.id });
			subject = record.id;
		} else {
			if (
				!previous ||
				previous.withdrawnAt ||
				(input.action !== "withdraw" && previous.expired)
			)
				throw new PublicError("Revision unavailable");
			const changes =
				input.action === "review"
					? { reviewedAt: now, reviewedBy: actor.userId }
					: input.action === "publish"
						? { publishedAt: now, publishedBy: actor.userId }
						: { withdrawnAt: now, withdrawnBy: actor.userId };
			const [record] = await tx
				.update(p)
				.set(changes)
				.where(
					and(
						permission,
						eq(p.id, input.id),
						isNull(p.withdrawnAt),
						input.action === "review"
							? isNull(p.reviewedAt)
							: input.action === "publish"
								? and(isNotNull(p.reviewedAt), isNull(p.publishedAt))
								: undefined,
					),
				)
				.returning({ id: p.id });
			if (!record) throw new PublicError("Revision unavailable");
			subject = record.id;
		}
		await appendAuditEvent(tx, {
			actor: createAuditActor("user", actor.userId),
			action: `${forms ? "form" : "site"}.${input.action}`,
			subject: createAuditSubject("publication", subject),
			metadata: { officeId: actor.officeId ?? null },
		});
		return subject;
	});
}
