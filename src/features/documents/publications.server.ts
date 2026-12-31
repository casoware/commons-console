import {
	and,
	desc,
	eq,
	inArray,
	isNull,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
	documentAccess as access,
	accessGrants as grants,
	documentReleases as releases,
	user,
	documentVersions as versions,
} from "#/db/schema";
import {
	type Actor,
	assigned,
	can,
	publicSiteEnabled,
	verified,
} from "#/features/access/access-sql.server";
import { canViewHome, today } from "#/features/properties/access.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import {
	searchAfter,
	searchPage,
	searchQuery,
	searchRank,
	searchTimestamp,
} from "#/integrations/search/search.server";
import { parseSearchInput } from "#/integrations/search/validation";
import { type LibraryInput, releaseInput } from "./input";

type Database = NodePgDatabase<typeof import("#/db/schema")>;
type Reader = Actor | null;

function audience(actor: Reader) {
	const published = sql`(${releases.audience}='public' and ${publicSiteEnabled()})`;
	if (!actor) return published;
	return sql`(${published} or (${verified(actor)} and (
 (${releases.audience}='individual' and ${releases.recipientId}=${actor.userId} and ${!actor.officeId})
 or exists(select 1 from ${grants} where ${assigned(actor)} and ${grants.action}='documents.view' and ${grants.mailboxId} is null
 and ((${releases.audience} in ('board','committee','officer') and ${grants.role}=${releases.audience} and ${grants.propertyId} is null)
 or (${releases.audience}='member' and ${grants.role} in ('resident','owner') and ${grants.propertyId} is not null
 and ${canViewHome(actor, sql`${grants.propertyId}::uuid`)}))
 ))))`;
}

function direct(actor: Reader, documentId: SQLWrapper, append = false) {
	if (!actor) return sql<boolean>`false`;
	return sql<boolean>`(${verified(actor)} and exists(select 1 from ${access}
 where ${access.userId}=${actor.userId} and ${access.documentId}=${documentId} ${append ? sql`and ${access.canAppend}` : sql``}))`;
}
const authored = (actor: Reader) => direct(actor, versions.documentId, true);
const manager = (actor: Reader) =>
	actor
		? sql<boolean>`(${authored(actor)} and ${can(actor, "documents.publish")})`
		: sql<boolean>`false`;
const effective = sql`(${versions.effectiveOn} is null or ${versions.effectiveOn}<=${today}) and (${versions.expiresOn} is null or ${versions.expiresOn}>${today})`;
const live = (actor: Reader) =>
	sql`${releases.publishedAt} is not null and ${releases.withdrawnAt} is null and ${audience(actor)}`;
export function visibleVersion(actor: Reader) {
	return sql<boolean>`(${direct(actor, versions.documentId)} or (${effective}
 and exists(select 1 from ${releases} where ${releases.versionId}=${versions.id} and ${live(actor)})))`;
}

export async function release(db: Database, actor: Actor, raw: unknown) {
	const input = releaseInput.parse(raw);
	return db.transaction(async (tx) => {
		// Lock the file and the publisher's grant before allocating a release.
		const [version] = await tx
			.select({ id: versions.id })
			.from(versions)
			.innerJoin(access, eq(access.documentId, versions.documentId))
			.where(
				and(
					eq(versions.id, input.versionId),
					eq(access.userId, actor.userId),
					manager(actor),
				),
			)
			.for("update");
		if (!version) throw new Error("Unavailable");
		let id: string;
		if (input.action === "approve") {
			if ((input.audience === "individual") !== !!input.email)
				throw new Error("Choose a recipient");
			const [recipient] = input.email
				? await tx
						.select({ id: user.id })
						.from(user)
						.where(
							and(
								eq(user.email, input.email.toLowerCase()),
								eq(user.emailVerified, true),
								managerRecipient(actor, version.id),
							),
						)
				: [];
			if (input.email && !recipient) throw new Error("Recipient unavailable");
			const [duplicate] = await tx
				.select({ id: releases.id })
				.from(releases)
				.where(
					and(
						eq(releases.versionId, version.id),
						eq(releases.audience, input.audience),
						isNull(releases.withdrawnAt),
						recipient
							? eq(releases.recipientId, recipient.id)
							: isNull(releases.recipientId),
					),
				);
			if (duplicate) throw new Error("Already approved");
			const [row] = await tx
				.insert(releases)
				.values({
					versionId: version.id,
					audience: input.audience,
					recipientId: recipient?.id,
					approvedBy: actor.userId,
				})
				.returning({ id: releases.id });
			id = row.id;
		} else {
			const now = sql<Date>`statement_timestamp()`;
			const [row] = await tx
				.update(releases)
				.set(
					input.action === "publish"
						? { publishedAt: now, publishedBy: actor.userId }
						: { withdrawnAt: now, withdrawnBy: actor.userId },
				)
				.where(
					and(
						eq(releases.id, input.releaseId),
						eq(releases.versionId, version.id),
						isNull(releases.withdrawnAt),
						input.action === "publish"
							? isNull(releases.publishedAt)
							: undefined,
						managerRecipient(actor, version.id),
					),
				)
				.returning({ id: releases.id });
			if (!row) throw new Error("Release unavailable");
			id = row.id;
		}
		await appendAuditEvent(tx, {
			actor: createAuditActor("user", actor.userId),
			action: `document.${input.action}`,
			subject: createAuditSubject("document-release", id),
			metadata: { versionId: version.id, officeId: actor.officeId ?? null },
		});
		return id;
	});
}

function managerRecipient(actor: Actor, id: string) {
	return sql`exists(select 1 from ${versions} where ${versions.id}=${id} and ${manager(actor)})`;
}

const due = sql`${versions.remindedAt} is not null and ${versions.remindOn}<=${today}`;
export async function listLibrary(
	db: Database,
	actor: Reader,
	input: LibraryInput,
	exporting = false,
) {
	const size = 20;
	const search = input.query
		? parseSearchInput({
				query: input.query,
				cursor: input.cursor,
				limit: size,
			})
		: null;
	const query = searchQuery(search?.query ?? "");
	const rank = search ? searchRank(versions.searchVector, query) : sql`0::real`;
	const permission = exporting
		? actor
			? can(actor, "documents.export")
			: sql`false`
		: undefined;
	// Pick the newest version among authorized rows before filtering by filename.
	// A hidden draft must never displace an earlier public release.
	const available = db
		.select({
			id: versions.id,
			position:
				sql<number>`row_number() over(partition by ${versions.documentId} order by ${versions.version} desc)`.as(
					"position",
				),
		})
		.from(versions)
		.where(and(visibleVersion(actor), permission))
		.as("available");
	const filters = and(
		input.documentId
			? eq(versions.documentId, input.documentId)
			: input.due
				? and(authored(actor), due)
				: eq(available.position, 1),
		input.category ? eq(versions.category, input.category) : undefined,
		input.folder ? eq(versions.folder, input.folder) : undefined,
		search ? sql`${versions.searchVector} @@ ${query}` : undefined,
	);
	const selected = await db
		.select({
			row: {
				documentId: versions.documentId,
				versionId: versions.id,
				version: versions.version,
				name: versions.name,
				byteCount: versions.byteCount,
				createdAt: versions.createdAt,
				category: versions.category,
				folder: versions.folder,
				effectiveOn: versions.effectiveOn,
				expiresOn: versions.expiresOn,
				remindOn: sql<
					string | null
				>`case when ${authored(actor)} then ${versions.remindOn} end`,
				reminderDue: sql<boolean>`(${authored(actor)} and ${due})`,
				canAppend: authored(actor),
				canPublish: manager(actor),
			},
			id: versions.id,
			rankText: sql<string>`(${rank})::text`,
			updatedAtText: searchTimestamp(versions.createdAt),
		})
		.from(versions)
		.innerJoin(available, eq(available.id, versions.id))
		.where(
			and(
				filters,
				searchAfter(rank, versions.createdAt, versions.id, search?.cursor),
			),
		)
		.orderBy(
			...(search
				? [desc(rank)]
				: input.documentId
					? [desc(versions.version)]
					: []),
			desc(versions.createdAt),
			desc(versions.id),
		)
		.limit(size + 1)
		.offset(search ? 0 : input.page * size);
	const page = searchPage(selected, size);
	const history = selected.length
		? await db
				.select({
					id: releases.id,
					versionId: releases.versionId,
					audience: releases.audience,
					approvedAt: releases.approvedAt,
					publishedAt: releases.publishedAt,
					withdrawnAt: releases.withdrawnAt,
					approver: sql<
						string | null
					>`case when ${authored(actor)} then ${user.name} end`,
					recipient: sql<
						string | null
					>`case when ${manager(actor)} then (select email from "user" recipient where recipient.id=${releases.recipientId}) end`,
				})
				.from(releases)
				.innerJoin(versions, eq(versions.id, releases.versionId))
				.innerJoin(user, eq(user.id, releases.approvedBy))
				.where(
					and(
						inArray(
							releases.versionId,
							selected.slice(0, size).map((r) => r.id),
						),
						visibleVersion(actor),
						permission,
						sql`(${authored(actor)} or (${live(actor)} and ${effective}))`,
					),
				)
				.orderBy(desc(releases.approvedAt))
		: [];
	const totals = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(versions)
		.innerJoin(available, eq(available.id, versions.id))
		.where(filters);
	const checklist =
		actor && !exporting && !input.documentId
			? await db
					.selectDistinct({ category: versions.category })
					.from(versions)
					.where(
						and(
							visibleVersion(actor),
							effective,
							sql`exists(select 1 from ${releases} where ${releases.versionId}=${versions.id} and ${releases.publishedAt} is not null and ${releases.withdrawnAt} is null and (${authored(actor)} or ${audience(actor)}))`,
						),
					)
			: [];
	return {
		rows: page.results.map(({ row, rank }) => ({
			...row,
			rank,
			createdAt: row.createdAt.toISOString(),
			history: history.filter((r) => r.versionId === row.versionId),
		})),
		hasMore: selected.length > size,
		nextCursor: search ? page.nextCursor : null,
		total: totals[0].count,
		checklist: checklist.map((r) => r.category),
	};
}
