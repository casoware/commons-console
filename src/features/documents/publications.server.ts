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
	documents,
	accessGrants as grants,
	offices,
	documentReleases as releases,
	user,
	documentVersions as versions,
} from "#/db/schema";
import {
	type Actor,
	assigned,
	can,
	type JobActor,
	publicSiteEnabled,
	verified,
	within,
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
import { PublicError } from "#/lib/public-error";
import { type Audience, widest } from "./audience";
import { evidenceReadable, unattached } from "./evidence.server";
import {
	type EvidenceKind,
	evidenceKinds,
	type LibraryInput,
	openEvidenceInput,
} from "./input";

type Database = NodePgDatabase<typeof import("#/db/schema")>;
type Reader = Actor | null;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export class DocumentRefusal extends PublicError {}
export function ensure(ok: unknown, message: string): asserts ok {
	if (!ok) throw new DocumentRefusal(message);
}

// Accounts that evidence from before it followed its record still opens for.
const listed = (actor: JobActor) =>
	sql<boolean>`${documents.id} in (select ${access.documentId} from ${access} where ${access.userId}=${actor.userId})`;

// The board: a person who holds one of these rights through an office, a board
// term or as a right of their own. Committees are not part of it, and a resident
// holds documents.view for a home, which is something else.
const library = sql<boolean>`${documents.evidence} is null`;
type Keeping = "documents.correct" | "documents.publish";
const through = (actor: Actor, actions: string[], roles: string[]) =>
	sql`exists(select 1 from ${grants} where ${assigned(actor)} and ${grants.propertyId} is null and ${grants.mailboxId} is null
 and ${grants.action} in (${list(actions)}) and ${grants.role} in (${list(roles)}))`;
const list = (values: string[]) =>
	sql.join(
		values.map((value) => sql`${value}`),
		sql`,`,
	);
// The board opens every document and sees every folder.
export const boardReads = (actor: Actor) =>
	sql<boolean>`(${verified(actor)} and (${through(actor, ["documents.view"], ["officer", "board"])}
 or ${through(actor, ["documents.correct", "documents.publish"], ["officer", "board", "administrator"])}))`;
/** The board may do this to every folder and document. */
export const boardMay = (actor: Actor, action: Keeping) =>
	sql<boolean>`(${verified(actor)} and ${through(actor, [action], ["officer", "board", "administrator"])})`;
// A committee with such a right reaches the documents it added and no others.
// Use this where the document itself is in the query.
const added = (actor: Actor, ...actions: Keeping[]) =>
	actor.officeId
		? sql<boolean>`(${documents.officeId} in (select committee.id from office committee where committee.kind='committee')
 and ${within(actor, actions, documents.officeId)})`
		: sql<boolean>`false`;
const may = (actor: Actor, action: Keeping) =>
	sql<boolean>`(${library} and (${boardMay(actor, action)} or (${can(actor, action)} and ${added(actor, action)})))`;
export const editable = (actor: Actor) => may(actor, "documents.correct");
export const publishable = (actor: Actor) => may(actor, "documents.publish");

// Every version of a library document, drafts included. The author's account
// has no part in this: a successor gains it with the office and a predecessor
// loses it.
export function managedVersion(actor: Reader) {
	if (!actor) return sql<boolean>`false`;
	// One list of documents for the whole query, so the database works it out
	// once instead of once for each row.
	return sql<boolean>`(${versions.documentId} in (select ${documents.id} from ${documents} where ${library}
 and (${boardReads(actor)} or ((${can(actor, "documents.correct")} or ${can(actor, "documents.publish")}) and ${added(actor, "documents.correct", "documents.publish")}))))`;
}

// Somebody with an approved home, signed in as that person.
const own = (actor: Actor) =>
	sql`from ${grants} where ${assigned(actor)} and ${grants.action}='documents.view' and ${grants.mailboxId} is null
 and ${grants.role} in ('resident','owner') and ${grants.propertyId} is not null and ${canViewHome(actor, sql`${grants.propertyId}::uuid`)}`;
const member = (actor: Reader) =>
	actor && !actor.officeId
		? sql<boolean>`(${verified(actor)} and exists(select 1 ${own(actor)}))`
		: sql<boolean>`false`;
// The audience in this column includes the reader. The board is part of every
// audience. Members are part of the public, also while the website is closed to
// visitors.
export const reaches = (actor: Reader, column: SQLWrapper) =>
	sql<boolean>`(${actor ? boardReads(actor) : sql`false`} or (${column}='public' and (${publicSiteEnabled()} or ${member(actor)}))
 or (${column}='member' and ${member(actor)}))`;

// Who a release reaches. What the person holds does not depend on the release,
// so each part below is one question the database answers once for the query.
// Officer and committee grants belong to an office, all others to a person.
const open = (
	actor: Reader,
) => sql`((${releases.audience} in ('public','member') and ${reaches(actor, releases.audience)})
 or ${earlier(actor)})`;
function earlier(actor: Reader) {
	if (!actor) return sql`false`;
	const holds = sql`from ${grants} where ${assigned(actor)} and ${grants.action}='documents.view' and ${grants.mailboxId} is null`;
	const named = actor.officeId
		? sql`(${releases.audience} in ('committee','officer') and (${releases.audienceOfficeId} is null or ${within(actor, "documents.view", releases.audienceOfficeId)})
 and ${releases.audience} in (select ${grants.role} ${holds} and ${grants.propertyId} is null))`
		: sql`(${releases.audience}='board' and exists(select 1 ${holds} and ${grants.role}='board' and ${grants.propertyId} is null))`;
	return sql`(${verified(actor)} and ${named})`;
}
/** The home of this release has other owners since. */
export const soldSince = sql<boolean>`exists(select 1 from title_change sale where sale.property_id=${releases.propertyId} and sale.created_at>${releases.publishedAt})`;
// Shared with one home: the people approved for it, as long as they are. A sale
// ends it, because a letter to one owner is no business of the next. Releases to
// one account are from before and reach that account.
function personal(actor: Reader) {
	if (!actor || actor.officeId) return sql`false`;
	return sql`(${verified(actor)} and ((${releases.audience}='individual' and ${releases.recipientId}=${actor.userId})
 or (${releases.audience}='household' and ${releases.propertyId} in (select ${grants.propertyId}::uuid ${own(actor)})
 and not ${soldSince})))`;
}
const audience = (actor: Reader) => sql`(${open(actor)} or ${personal(actor)})`;

const effective = sql<boolean>`((${versions.effectiveOn} is null or ${versions.effectiveOn}<=${today}) and (${versions.expiresOn} is null or ${versions.expiresOn}>${today}))`;
const live = (actor: Reader, reach: (actor: Reader) => SQLWrapper = audience) =>
	sql`${releases.publishedAt} is not null and ${releases.withdrawnAt} is null and ${reach(actor)}`;
const releasedVersion = (
	actor: Reader,
	reach: (actor: Reader) => SQLWrapper = audience,
) =>
	sql<boolean>`(${effective} and ${versions.id} in (select ${releases.versionId} from ${releases} where ${live(actor, reach)})
 and ${versions.documentId} in (select ${documents.id} from ${documents} where ${library}))`;
/** What is in the tree of this reader. */
export const treeVersion = (actor: Reader) =>
	sql<boolean>`(${managedVersion(actor)} or ${releasedVersion(actor, open)})`;
/** What is shared with a home of this reader, or with them alone. */
export const sharedVersion = (actor: Reader) =>
	releasedVersion(actor, personal);
// Library material only. Lists, search, counts, the checklist and the index
// export use this, so evidence never shows up there.
export const libraryVersion = (actor: Reader) =>
	sql<boolean>`(${managedVersion(actor)} or ${releasedVersion(actor)})`;

// Evidence goes by the record it belongs to. Until a record refers to it, only
// its author can open it, and only with the right to add such evidence. This
// starts from the evidence of a kind, so the cost depends on those files and
// not on the size of the library.
const file = { id: sql`file.id`, createdBy: sql`file.created_by` };
function evidenceVersion(
	actor: Reader,
	only?: EvidenceKind,
	rule = evidenceReadable,
) {
	if (!actor) return sql<boolean>`false`;
	const kinds = only ? [only] : evidenceKinds;
	return sql<boolean>`(${verified(actor)} and (${sql.join(
		kinds.map(
			(kind) =>
				sql`${versions.id} in (select file.id from ${documents} join ${versions} file on file.document_id=${documents.id}
 where ${documents.evidence}=${kind} and (not ${documents.held} or ${listed(actor)}) and ${rule(actor, kind, file)})`,
		),
		sql` or `,
	)}))`;
}
// The one rule for delivery. A feature that shows its own evidence names the
// kind, which gives the same answer for that evidence at less cost.
export const visibleVersion = (actor: Reader, kind?: EvidenceKind) =>
	sql<boolean>`(${libraryVersion(actor)} or ${evidenceVersion(actor, kind)})`;
// What a record of this kind may refer to: its own evidence, or a library
// document already released to the person. A draft has to be added as evidence,
// so that attaching it never leaves it under library rights. A recovery and a
// logged call or letter take a file their author added, and nothing else of
// that kind.
export function attachable(actor: Actor, kind: EvidenceKind) {
	if (kind === "recovery") return evidenceVersion(actor, kind, unattached);
	const own = evidenceVersion(
		actor,
		kind,
		// A call or a matter takes a new file. One from another record would show
		// it to the readers of this one.
		kind === "contact" || kind === "matter" ? unattached : evidenceReadable,
	);
	// The board reaches every document, so for it only the release counts.
	return sql<boolean>`(${own} or ${releasedVersion(actor)} or (${managedVersion(actor)} and ${releasedVersion(actor, () => sql`true`)}))`;
}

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
// Evidence from before the upgrade opens only for the account that added it.
// An administrator can let it follow its records, one kind at a time.
export async function openEvidence(db: Database, actor: Actor, raw: unknown) {
	const { kind } = openEvidenceInput.parse(raw);
	return db.transaction(async (tx) => {
		ensure(
			await holdRight(tx, actor, "access.manage"),
			"Only a superuser can change who opens earlier evidence.",
		);
		const rows = await tx
			.update(documents)
			.set({ held: false })
			.where(
				and(
					can(actor, "access.manage"),
					documents.held,
					eq(documents.evidence, kind),
				),
			)
			.returning({ id: documents.id });
		for (const { id } of rows)
			await appendAuditEvent(tx, {
				actor: createAuditActor("user", actor.userId),
				action: "document.open-evidence",
				subject: createAuditSubject("document", id),
				metadata: { kind, officeId: actor.officeId ?? null },
			});
		return rows.length;
	});
}
// Name the person and the office they acted in, for those who manage the file.
const signed = (managed: SQLWrapper, person: SQLWrapper, office: SQLWrapper) =>
	sql<
		string | null
	>`case when ${managed} then (select concat_ws(', ',signer.name,(select acting.title from ${offices} acting where acting.id=${office})) from ${user} signer where signer.id=${person}) end`;
// The widest audience with a release in force, whatever the dates of the version.
const released = (kind: Audience) =>
	sql`exists(select 1 from ${versions} out join ${releases} on ${releases.versionId}=out.id where out.document_id=${documents.id}
 and ${releases.audience}=${kind} and ${releases.publishedAt} is not null and ${releases.withdrawnAt} is null)`;
export const audienceOf = sql<Audience>`case when ${released("public")} then 'public' when ${released("member")} then 'member' else 'board' end`;
/** What a document is called in the library, whichever version is open. */
export const nameOf = sql<string>`coalesce(${documents.name},${versions.name})`;

const due = sql`${versions.remindedAt} is not null and ${versions.remindOn}<=${today}`;
/** How many documents the person keeps whose reminder came. */
export async function countDue(db: Database, actor: Actor) {
	const [row] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(versions)
		.where(and(managedVersion(actor), due));
	return row.count;
}
export async function listLibrary(
	db: Database,
	actor: Reader,
	input: LibraryInput,
	exporting = false,
	// Of these documents only, more of them at a time, or with the checklist.
	{
		ids,
		size = 20,
		checklist: listing = false,
	}: { ids?: string[]; size?: number; checklist?: boolean } = {},
) {
	const search = input.query
		? parseSearchInput({
				query: input.query,
				cursor: input.cursor,
				limit: size,
			})
		: null;
	const query = searchQuery(search?.query ?? "");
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
			// Worked out once for each version here, and used in every column below.
			managed: managedVersion(actor).as("managed"),
		})
		.from(versions)
		.where(and(libraryVersion(actor), permission))
		.as("available");
	const { managed } = available;
	// The name of the document, and the name of the file and its category. Old
	// versions also carry the folder they were in, which only the board may find.
	const words = sql`case when ${managed} then ${versions.searchVector} else ts_filter(${versions.searchVector},'{a}') end`;
	const rank = search
		? sql`greatest(${searchRank(documents.searchVector, query)},${searchRank(words, query)})`
		: sql`0::real`;
	const filters = and(
		input.documentId
			? eq(versions.documentId, input.documentId)
			: input.due
				? sql`(${managed} and ${due})`
				: eq(available.position, 1),
		input.category ? eq(versions.category, input.category) : undefined,
		ids ? inArray(versions.documentId, ids) : undefined,
		search
			? sql`(${documents.searchVector} @@ ${query} or ${words} @@ ${query})`
			: undefined,
	);
	const selected = await db
		.select({
			row: {
				documentId: versions.documentId,
				versionId: versions.id,
				version: versions.version,
				name: nameOf,
				// The name of the file that was added.
				fileName: versions.name,
				byteCount: versions.byteCount,
				createdAt: versions.createdAt,
				category: versions.category,
				// What the board sees. Everybody else gets it from their releases.
				audience: sql<Audience | null>`case when ${managed} then ${audienceOf} end`,
				newest: sql<boolean>`(${managed} and ${versions.version}=${documents.currentVersion})`,
				effectiveOn: versions.effectiveOn,
				expiresOn: versions.expiresOn,
				remindOn: sql<
					string | null
				>`case when ${managed} then ${versions.remindOn} end`,
				reminderDue: sql<boolean>`(${managed} and ${due})`,
				managed: sql<boolean>`${managed}`,
				canAppend: actor ? editable(actor) : sql<boolean>`false`,
				canPublish: actor ? publishable(actor) : sql<boolean>`false`,
				author: signed(managed, versions.createdBy, versions.officeId),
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
	const [history, totals, checklist] = await Promise.all([
		selected.length
			? db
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
							managed,
							releases.approvedBy,
							releases.approvedOfficeId,
						),
						publisher: signed(
							managed,
							releases.publishedBy,
							releases.publishedOfficeId,
						),
						withdrawer: signed(
							managed,
							releases.withdrawnBy,
							releases.withdrawnOfficeId,
						),
						// The home of a shared document, for the board and for that home.
						home: sql<
							string | null
						>`(select home.street_address from property home where home.id=${releases.propertyId})`,
						propertyId: releases.propertyId,
						// A share that a sale ended. It reaches nobody, and the board can
						// share the document again.
						ended: soldSince,
						reason: sql<
							string | null
						>`case when ${managed} then ${releases.withdrawnReason} end`,
						recipient: sql<
							string | null
						>`case when ${managed} then (select coalesce(closed_address,email) from "user" recipient where recipient.id=${releases.recipientId}) end`,
					})
					.from(releases)
					.innerJoin(available, eq(available.id, releases.versionId))
					.innerJoin(versions, eq(versions.id, releases.versionId))
					.leftJoin(offices, eq(offices.id, releases.audienceOfficeId))
					.where(
						and(
							inArray(
								releases.versionId,
								selected.slice(0, size).map((r) => r.id),
							),
							sql`(${managed} or (${live(actor)} and ${effective}))`,
						),
					)
					.orderBy(desc(releases.approvedAt))
			: [],
		db
			.select({ count: sql<number>`count(*)::int` })
			.from(versions)
			.innerJoin(available, eq(available.id, versions.id))
			.innerJoin(documents, eq(documents.id, versions.documentId))
			.where(filters),
		actor && listing
			? db
					.selectDistinct({ category: versions.category })
					.from(versions)
					.innerJoin(available, eq(available.id, versions.id))
					.where(
						and(
							effective,
							sql`exists(select 1 from ${releases} where ${releases.versionId}=${versions.id} and ${releases.publishedAt} is not null and ${releases.withdrawnAt} is null and (${managed} or ${audience(actor)}))`,
						),
					)
			: [],
	]);
	return {
		rows: page.results.map(({ row, rank }) => ({
			...row,
			rank,
			createdAt: row.createdAt.toISOString(),
			audience:
				row.audience ??
				widest(
					history
						.filter((r) => r.versionId === row.versionId)
						.flatMap((r) =>
							r.audience === "public" || r.audience === "member"
								? [r.audience]
								: [],
						),
				),
			history: history.filter((r) => r.versionId === row.versionId),
		})),
		hasMore: selected.length > size,
		nextCursor: search ? page.nextCursor : null,
		total: totals[0].count,
		checklist: checklist.map((r) => r.category),
	};
}
export type LibraryRow = Awaited<
	ReturnType<typeof listLibrary>
>["rows"][number];
