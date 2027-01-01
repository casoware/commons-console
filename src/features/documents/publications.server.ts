import {
	and,
	asc,
	desc,
	eq,
	inArray,
	isNotNull,
	isNull,
	or,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
	documents,
	accessGrants as grants,
	offices,
	officeTerms,
	documentReleases as releases,
	user,
	documentVersions as versions,
} from "#/db/schema";
import {
	type Actor,
	active,
	assigned,
	can,
	canQueued,
	type JobActor,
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
import {
	keeperInput,
	type LibraryInput,
	openReleasesInput,
	reassignInput,
	releaseInput,
} from "./input";

type Database = NodePgDatabase<typeof import("#/db/schema")>;
type Reader = Actor | null;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export class DocumentRefusal extends Error {}
function ensure(ok: unknown, message: string): asserts ok {
	if (!ok) throw new DocumentRefusal(message);
}

// The keeper. An office reaches its own documents and the ones without an
// office of their own. Board and administrator grants reach only the latter.
// Use this where the document itself is in the query.
const kept = (actor: JobActor) =>
	sql<boolean>`(${documents.officeId} is null or ${documents.officeId}=${actor.officeId ?? null}::uuid)`;
const keptVersion = (actor: JobActor, right: SQLWrapper) =>
	sql<boolean>`(${right} and exists(select 1 from ${documents} where ${documents.id}=${versions.documentId} and ${kept(actor)}))`;

export const editable = (actor: Actor) =>
	sql<boolean>`(${can(actor, "documents.correct")} and ${kept(actor)})`;
const publishable = (actor: Actor) =>
	sql<boolean>`(${can(actor, "documents.publish")} and ${kept(actor)})`;

// An emergency stop, and nothing more. An office that publishes documents may
// withdraw what another office has open to the public or to members. It gains
// no draft, no new version and no way to publish the file again.
const stoppable = (actor: Actor) =>
	sql<boolean>`(${!!actor.officeId} and ${can(actor, "documents.publish")} and not ${kept(actor)}
 and ${releases.audience} in ('public','member') and ${releases.publishedAt} is not null and ${releases.withdrawnAt} is null)`;

// Every version of a document, drafts included. The author's account has no
// part in this: a successor gains it with the office and a predecessor loses it.
export function managedVersion(actor: Reader) {
	if (!actor) return sql<boolean>`false`;
	return keptVersion(
		actor,
		sql`(${can(actor, "documents.correct")} or ${can(actor, "documents.publish")})`,
	);
}
// The same rule for a recorded approver, when no session of theirs is present.
export function managedVersionQueued(actor: JobActor) {
	return keptVersion(
		actor,
		sql`(${canQueued(actor, "documents.correct")} or ${canQueued(actor, "documents.publish")})`,
	);
}

function audience(actor: Reader) {
	const published = sql`(${releases.audience}='public' and ${publicSiteEnabled()})`;
	if (!actor) return published;
	return sql`(${published} or (${verified(actor)} and (
 (${releases.audience}='individual' and ${releases.recipientId}=${actor.userId} and ${!actor.officeId})
 or exists(select 1 from ${grants} where ${assigned(actor)} and ${grants.action}='documents.view' and ${grants.mailboxId} is null
 and ((${releases.audience}='board' and ${grants.role}='board' and ${grants.propertyId} is null)
 or (${releases.audience} in ('committee','officer') and ${grants.role}=${releases.audience} and ${grants.propertyId} is null
 and (${releases.audienceOfficeId} is null or ${releases.audienceOfficeId}=${grants.officeId}))
 or (${releases.audience}='member' and ${grants.role} in ('resident','owner') and ${grants.propertyId} is not null
 and ${canViewHome(actor, sql`${grants.propertyId}::uuid`)}))
 ))))`;
}

const effective = sql<boolean>`((${versions.effectiveOn} is null or ${versions.effectiveOn}<=${today}) and (${versions.expiresOn} is null or ${versions.expiresOn}>${today}))`;
const live = (actor: Reader) =>
	sql`${releases.publishedAt} is not null and ${releases.withdrawnAt} is null and ${audience(actor)}`;
// The one rule for delivery, lists, search, counts, previews, exports and for
// evidence shown by other features.
export function visibleVersion(actor: Reader) {
	return sql<boolean>`(${managedVersion(actor)} or (${effective}
 and exists(select 1 from ${releases} where ${releases.versionId}=${versions.id} and ${live(actor)})))`;
}

// An office that can look after a document: it holds a right to manage them.
const keeper = sql<boolean>`exists(select 1 from ${grants} where ${grants.officeId}=${offices.id} and ${active(grants)}
 and ${grants.action} in ('documents.correct','documents.publish') and ${grants.propertyId} is null and ${grants.mailboxId} is null)`;
const held = sql<boolean>`exists(select 1 from ${officeTerms} where ${officeTerms.officeId}=${offices.id} and ${active(officeTerms)})`;

// Lock the grant behind an action, so a revocation waits for this change and a
// change waits for a revocation. Returns false without the right.
export async function holdRight(tx: Tx, actor: Actor, action: string) {
	const [grant] = await tx
		.select({ id: grants.id })
		.from(grants)
		.where(
			and(
				can(actor, action),
				assigned(actor),
				eq(grants.action, action),
				isNull(grants.propertyId),
				isNull(grants.mailboxId),
			),
		)
		.for("share");
	return !!grant;
}
export async function canKeep(db: Database | Tx, id: string) {
	const [office] = await db
		.select({ id: offices.id })
		.from(offices)
		.where(and(eq(offices.id, id), keeper));
	return !!office;
}

export async function documentOptions(db: Database, actor: Actor) {
	const [rights] = await db
		.select({
			upload: can(actor, "documents.correct"),
			publish: can(actor, "documents.publish"),
			assign: can(actor, "access.manage"),
		})
		.from(sql`(values(1)) as scope`);
	const list = await db
		.select({
			id: offices.id,
			title: offices.title,
			kind: offices.kind,
			keeps: sql<boolean>`${keeper}`,
		})
		.from(offices)
		.where(
			or(
				can(actor, "documents.correct"),
				can(actor, "documents.publish"),
				can(actor, "access.manage"),
			),
		)
		.orderBy(asc(offices.title));
	return { ...rights, officeId: actor.officeId ?? null, offices: list };
}

const unpublishable =
	"You can no longer publish or withdraw this document. Check the office you act in.";
export async function release(db: Database, actor: Actor, raw: unknown) {
	const input = releaseInput.parse(raw);
	const officeId = actor.officeId ?? null;
	return db.transaction(async (tx) => {
		// Lock the publisher's grant and the document before allocating a release.
		// Moving the document to another office waits for the same lock.
		ensure(await holdRight(tx, actor, "documents.publish"), unpublishable);
		const [own] = await tx
			.select({ id: versions.id })
			.from(versions)
			.innerJoin(documents, eq(documents.id, versions.documentId))
			.where(and(eq(versions.id, input.versionId), publishable(actor)))
			.for("update");
		const [other] =
			!own && input.action === "withdraw"
				? await tx
						.select({ id: versions.id, keeperId: documents.officeId })
						.from(releases)
						.innerJoin(versions, eq(versions.id, releases.versionId))
						.innerJoin(documents, eq(documents.id, versions.documentId))
						.where(
							and(
								eq(releases.id, input.releaseId),
								eq(versions.id, input.versionId),
								stoppable(actor),
							),
						)
						.for("update")
				: [];
		const version = own ?? other;
		ensure(version, unpublishable);
		const reason = input.action === "withdraw" ? input.reason : undefined;
		ensure(
			!other || reason,
			"Give a reason. The office that keeps the document sees it.",
		);
		let id: string;
		if (input.action === "approve") {
			ensure(
				(input.audience === "individual") === !!input.email,
				"Enter the email address of the person.",
			);
			const audienceOfficeId = input.officeId || null;
			if (audienceOfficeId) {
				const [office] = await tx
					.select({ kind: offices.kind })
					.from(offices)
					.where(eq(offices.id, audienceOfficeId));
				ensure(
					office?.kind === input.audience,
					"Choose an office or committee from the list.",
				);
			}
			const [recipient] = input.email
				? await tx
						.select({ id: user.id })
						.from(user)
						.where(
							and(
								eq(user.email, input.email.toLowerCase()),
								eq(user.emailVerified, true),
								can(actor, "documents.publish"),
							),
						)
				: [];
			ensure(
				!input.email || recipient,
				"No verified account uses that email address.",
			);
			const [duplicate] = await tx
				.select({ id: releases.id })
				.from(releases)
				.where(
					and(
						eq(releases.versionId, version.id),
						eq(releases.audience, input.audience),
						isNull(releases.withdrawnAt),
						audienceOfficeId
							? eq(releases.audienceOfficeId, audienceOfficeId)
							: isNull(releases.audienceOfficeId),
						recipient
							? eq(releases.recipientId, recipient.id)
							: isNull(releases.recipientId),
					),
				);
			ensure(!duplicate, "This version is already approved for that audience.");
			const [row] = await tx
				.insert(releases)
				.values({
					versionId: version.id,
					audience: input.audience,
					audienceOfficeId,
					recipientId: recipient?.id,
					approvedBy: actor.userId,
					approvedOfficeId: officeId,
				})
				.returning({ id: releases.id });
			id = row.id;
		} else {
			const now = sql<Date>`statement_timestamp()`;
			const [row] = await tx
				.update(releases)
				.set(
					input.action === "publish"
						? {
								publishedAt: now,
								publishedBy: actor.userId,
								publishedOfficeId: officeId,
							}
						: {
								withdrawnAt: now,
								withdrawnBy: actor.userId,
								withdrawnOfficeId: officeId,
								withdrawnReason: reason,
							},
				)
				.where(
					and(
						eq(releases.id, input.releaseId),
						eq(releases.versionId, version.id),
						isNull(releases.withdrawnAt),
						input.action === "publish"
							? isNull(releases.publishedAt)
							: undefined,
						can(actor, "documents.publish"),
					),
				)
				.returning({ id: releases.id });
			ensure(row, "This release changed. Refresh to see its status.");
			id = row.id;
		}
		await appendAuditEvent(tx, {
			actor: createAuditActor("user", actor.userId),
			action: `document.${input.action}`,
			subject: createAuditSubject("document-release", id),
			metadata: {
				versionId: version.id,
				officeId,
				...(other ? { keeperId: other.keeperId, reason } : {}),
			},
		});
		return id;
	});
}

// What an office could stop in an emergency. The entry names the release. Its
// file still opens only for the people who can open it anyway.
export async function listOpenReleases(
	db: Database,
	actor: Actor,
	raw: unknown,
) {
	const input = openReleasesInput.parse(raw);
	const size = 20;
	const where = and(
		stoppable(actor),
		input.query
			? sql`strpos(lower(${versions.name}),lower(${input.query}))>0`
			: undefined,
	);
	const rows = await db
		.select({
			id: releases.id,
			versionId: versions.id,
			name: versions.name,
			version: versions.version,
			audience: releases.audience,
			publishedAt: releases.publishedAt,
			keeper: offices.title,
			readable: visibleVersion(actor),
		})
		.from(releases)
		.innerJoin(versions, eq(versions.id, releases.versionId))
		.innerJoin(documents, eq(documents.id, versions.documentId))
		.innerJoin(offices, eq(offices.id, documents.officeId))
		.where(where)
		.orderBy(desc(releases.publishedAt), asc(releases.id))
		.limit(size)
		.offset(input.page * size);
	const [totals] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(releases)
		.innerJoin(versions, eq(versions.id, releases.versionId))
		.innerJoin(documents, eq(documents.id, versions.documentId))
		.where(where);
	return { rows, total: totals.count, size };
}

// The administrator who appoints offices also decides which one keeps a
// document. This shows names and keepers, and opens no file.
export async function listKeepers(db: Database, actor: Actor, raw: unknown) {
	const input = keeperInput.parse(raw);
	const size = 50;
	const allowed = can(actor, "access.manage");
	// Nobody can currently act for this document through the office that keeps it.
	const unattended = sql<boolean>`(${documents.officeId} is not null and not exists(select 1 from ${offices} where ${offices.id}=${documents.officeId} and ${keeper} and ${held}))`;
	const where = and(
		allowed,
		input.office === "shared"
			? isNull(documents.officeId)
			: input.office === "unattended"
				? unattended
				: input.office
					? eq(documents.officeId, input.office)
					: undefined,
		input.query
			? sql`strpos(lower(${versions.name}),lower(${input.query}))>0`
			: undefined,
	);
	const current = and(
		eq(versions.documentId, documents.id),
		eq(versions.version, documents.currentVersion),
	);
	const rows = await db
		.select({
			documentId: documents.id,
			name: versions.name,
			office: offices.title,
			unattended,
		})
		.from(documents)
		.innerJoin(versions, current)
		.leftJoin(offices, eq(offices.id, documents.officeId))
		.where(where)
		.orderBy(desc(unattended), asc(versions.name), asc(documents.id))
		.limit(size)
		.offset(input.page * size);
	const [totals] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(documents)
		.innerJoin(versions, current)
		.where(where);
	return { rows, total: totals.count, size };
}
export async function reassign(db: Database, actor: Actor, raw: unknown) {
	const input = reassignInput.parse(raw);
	const ids = [...new Set(input.documentIds)];
	return db.transaction(async (tx) => {
		ensure(
			await holdRight(tx, actor, "access.manage"),
			"Only an administrator can change who keeps a document.",
		);
		ensure(
			!input.officeId || (await canKeep(tx, input.officeId)),
			"That office has no right to manage documents. Grant it one under Offices and access first.",
		);
		const rows = await tx
			.select({ id: documents.id, officeId: documents.officeId })
			.from(documents)
			.where(and(can(actor, "access.manage"), inArray(documents.id, ids)))
			.orderBy(asc(documents.id))
			.for("update");
		ensure(
			rows.length === ids.length,
			"The list changed. Refresh and try again.",
		);
		const moved = rows.filter((row) => row.officeId !== input.officeId);
		for (const row of moved) {
			await tx
				.update(documents)
				.set({ officeId: input.officeId })
				.where(and(can(actor, "access.manage"), eq(documents.id, row.id)));
			await appendAuditEvent(tx, {
				actor: createAuditActor("user", actor.userId),
				action: "document.reassign",
				subject: createAuditSubject("document", row.id),
				metadata: {
					from: row.officeId,
					to: input.officeId,
					officeId: actor.officeId ?? null,
				},
			});
		}
		return moved.length;
	});
}

// Name the person and the office they acted in, for those who manage the file.
const signed = (actor: Reader, person: SQLWrapper, office: SQLWrapper) =>
	sql<
		string | null
	>`case when ${managedVersion(actor)} then (select concat_ws(', ',signer.name,(select acting.title from ${offices} acting where acting.id=${office})) from ${user} signer where signer.id=${person}) end`;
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
				? and(managedVersion(actor), due)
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
				>`case when ${managedVersion(actor)} then ${versions.remindOn} end`,
				reminderDue: sql<boolean>`(${managedVersion(actor)} and ${due})`,
				managed: managedVersion(actor),
				canAppend: actor ? editable(actor) : sql<boolean>`false`,
				canPublish: actor ? publishable(actor) : sql<boolean>`false`,
				keeper: sql<
					string | null
				>`case when ${managedVersion(actor)} then (select ${offices.title} from ${offices} where ${offices.id}=${documents.officeId}) end`,
				author: signed(actor, versions.createdBy, versions.officeId),
				inEffect: effective,
			},
			id: versions.id,
			rankText: sql<string>`(${rank})::text`,
			updatedAtText: searchTimestamp(versions.createdAt),
		})
		.from(versions)
		.innerJoin(available, eq(available.id, versions.id))
		.innerJoin(documents, eq(documents.id, versions.documentId))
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
					documentId: versions.documentId,
					version: versions.version,
					audience: releases.audience,
					approvedAt: releases.approvedAt,
					publishedAt: releases.publishedAt,
					withdrawnAt: releases.withdrawnAt,
					office: offices.title,
					approver: signed(
						actor,
						releases.approvedBy,
						releases.approvedOfficeId,
					),
					publisher: signed(
						actor,
						releases.publishedBy,
						releases.publishedOfficeId,
					),
					withdrawer: signed(
						actor,
						releases.withdrawnBy,
						releases.withdrawnOfficeId,
					),
					reason: sql<
						string | null
					>`case when ${managedVersion(actor)} then ${releases.withdrawnReason} end`,
					recipient: sql<
						string | null
					>`case when ${managedVersion(actor)} then (select email from "user" recipient where recipient.id=${releases.recipientId}) end`,
				})
				.from(releases)
				.innerJoin(versions, eq(versions.id, releases.versionId))
				.leftJoin(offices, eq(offices.id, releases.audienceOfficeId))
				.where(
					and(
						// Tell the keeper about a stopped release, also when a newer
						// version is the one shown.
						or(
							inArray(
								releases.versionId,
								selected.slice(0, size).map((r) => r.id),
							),
							and(
								isNotNull(releases.withdrawnReason),
								inArray(
									versions.documentId,
									selected.slice(0, size).map((r) => r.row.documentId),
								),
							),
						),
						visibleVersion(actor),
						permission,
						sql`(${managedVersion(actor)} or (${live(actor)} and ${effective}))`,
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
							sql`exists(select 1 from ${releases} where ${releases.versionId}=${versions.id} and ${releases.publishedAt} is not null and ${releases.withdrawnAt} is null and (${managedVersion(actor)} or ${audience(actor)}))`,
						),
					)
			: [];
	return {
		rows: page.results.map(({ row, rank }) => ({
			...row,
			rank,
			createdAt: row.createdAt.toISOString(),
			history: history.filter((r) => r.versionId === row.versionId),
			stopped: history.filter(
				(r) =>
					!input.documentId &&
					r.reason &&
					r.documentId === row.documentId &&
					r.versionId !== row.versionId,
			),
		})),
		hasMore: selected.length > size,
		nextCursor: search ? page.nextCursor : null,
		total: totals[0].count,
		checklist: checklist.map((r) => r.category),
	};
}
