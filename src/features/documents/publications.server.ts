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
	documentAccess as access,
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
	type JobActor,
	publicSiteEnabled,
	under,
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
import { evidenceReadable, unattached } from "./evidence.server";
import {
	type EvidenceKind,
	evidenceKinds,
	keeperInput,
	type LibraryInput,
	openEvidenceInput,
	openReleasesInput,
	reassignInput,
	releaseInput,
} from "./input";

type Database = NodePgDatabase<typeof import("#/db/schema")>;
type Reader = Actor | null;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export class DocumentRefusal extends PublicError {}
function ensure(ok: unknown, message: string): asserts ok {
	if (!ok) throw new DocumentRefusal(message);
}

// Before documents belonged to offices, the uploader alone could open one. A
// held document keeps that reach, no wider, until an administrator hands it
// over. What somebody uploaded while in an office opens only while they act in
// one, so leaving office still ends it.
const listed = (actor: JobActor) =>
	sql<boolean>`${documents.id} in (select ${access.documentId} from ${access} where ${access.userId}=${actor.userId})`;
const serving = (t: SQLWrapper, at: SQLWrapper) =>
	sql`${t}.starts_at<=${at} and (${t}.ends_at is null or ${t}.ends_at>${at}) and (${t}.revoked_at is null or ${t}.revoked_at>${at})`;
// Held an office at that moment, by term or delegation.
const served = (actor: JobActor, at: SQLWrapper, officeId?: string) =>
	sql`exists(select 1 from office_term t where ${serving(sql`t`, at)} ${officeId ? sql`and t.office_id=${officeId}::uuid` : sql``}
 and (t.user_id=${actor.userId} or exists(select 1 from delegation d where d.term_id=t.id and d.user_id=${actor.userId} and ${serving(sql`d`, at)})))`;
// Starts from the held documents, which are few and only shrink in number.
const reader = (actor: Actor) =>
	sql<boolean>`${documents.id} in (select mine.id from ${documents} mine join ${access} on ${access.documentId}=mine.id
 where mine.held and ${access.userId}=${actor.userId} and ${
		actor.officeId
			? served(
					actor,
					sql`statement_timestamp()`,
					actor.seats ? undefined : actor.officeId,
				)
			: sql`not ${served(actor, sql`mine.created_at`)}`
 })`;

// The keeper of a library document. An office reaches its own documents and
// the ones without an office of their own. Board and administrator grants reach
// only the latter. Evidence has no keeper. Use this where the document itself
// is in the query.
const library = sql<boolean>`${documents.evidence} is null`;
type Keeping = "documents.correct" | "documents.publish";
const assignedTo = (actor: Actor, ...actions: Keeping[]) =>
	sql<boolean>`(${library} and not ${documents.held} and (${documents.officeId} is null or ${within(actor, actions, documents.officeId)}))`;
const kept = (actor: Actor, action: Keeping) =>
	sql<boolean>`(${can(actor, action)} and (${assignedTo(actor, action)} or (${library} and ${reader(actor)})))`;

export const editable = (actor: Actor) => kept(actor, "documents.correct");
const publishable = (actor: Actor) => kept(actor, "documents.publish");

// An emergency stop, and nothing more. An office that publishes documents may
// withdraw what another office has open to the public or to members. It gains
// no draft, no new version and no way to publish the file again.
const stoppable = (actor: Actor) =>
	sql<boolean>`(${!!actor.officeId} and ${can(actor, "documents.publish")} and ${library} and not ${publishable(actor)}
 and ${releases.audience} in ('public','member') and ${releases.publishedAt} is not null and ${releases.withdrawnAt} is null)`;

// Every version of a library document, drafts included. The author's account
// has no part in this: a successor gains it with the office and a predecessor
// loses it. Only a held document still goes by the account.
export function managedVersion(actor: Reader) {
	if (!actor) return sql<boolean>`false`;
	// One list of documents for the whole query, so the database works it out
	// once instead of once for each row.
	return sql<boolean>`(${versions.documentId} in (select ${documents.id} from ${documents} where ${library}
 and ((${can(actor, "documents.correct")} or ${can(actor, "documents.publish")}) and ${assignedTo(actor, "documents.correct", "documents.publish")} or (${verified(actor)} and ${reader(actor)}))))`;
}

// Who a release reaches. What the person holds does not depend on the release,
// so each part below is one question the database answers once for the query.
// Officer and committee grants belong to an office, all others to a person.
function audience(actor: Reader) {
	const published = sql`(${releases.audience}='public' and ${publicSiteEnabled()})`;
	if (!actor) return published;
	const holds = sql`from ${grants} where ${assigned(actor)} and ${grants.action}='documents.view' and ${grants.mailboxId} is null`;
	const named = actor.officeId
		? sql`(${releases.audience} in ('committee','officer') and (${releases.audienceOfficeId} is null or ${within(actor, "documents.view", releases.audienceOfficeId)})
 and ${releases.audience} in (select ${grants.role} ${holds} and ${grants.propertyId} is null))`
		: sql`((${releases.audience}='individual' and ${releases.recipientId}=${actor.userId})
 or (${releases.audience}='board' and exists(select 1 ${holds} and ${grants.role}='board' and ${grants.propertyId} is null))
 or (${releases.audience}='member' and exists(select 1 ${holds} and ${grants.role} in ('resident','owner') and ${grants.propertyId} is not null
 and ${canViewHome(actor, sql`${grants.propertyId}::uuid`)})))`;
	return sql`(${published} or (${verified(actor)} and ${named}))`;
}

const effective = sql<boolean>`((${versions.effectiveOn} is null or ${versions.effectiveOn}<=${today}) and (${versions.expiresOn} is null or ${versions.expiresOn}>${today}))`;
const live = (actor: Reader) =>
	sql`${releases.publishedAt} is not null and ${releases.withdrawnAt} is null and ${audience(actor)}`;
const releasedVersion = (actor: Reader) =>
	sql<boolean>`(${effective} and ${versions.id} in (select ${releases.versionId} from ${releases} where ${live(actor)})
 and ${versions.documentId} in (select ${documents.id} from ${documents} where ${library}))`;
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
	return sql<boolean>`(${own} or ${releasedVersion(actor)})`;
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
	const own = under(actor, "documents.correct").officeId ?? null;
	return { ...rights, officeId: own, offices: list };
}

const unpublishable =
	"You can no longer publish or withdraw this document. Check the office you act in.";
export async function release(db: Database, actor: Actor, raw: unknown) {
	const input = releaseInput.parse(raw);
	return db.transaction(async (tx) => {
		// Lock the publisher's grant and the document before allocating a release.
		// Moving the document to another office waits for the same lock.
		ensure(await holdRight(tx, actor, "documents.publish"), unpublishable);
		const [own] = await tx
			.select({ id: versions.id, keeperId: documents.officeId })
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
		const officeId =
			under(actor, "documents.publish", undefined, version.keeperId).officeId ??
			null;
		const reason = input.action === "withdraw" ? input.reason : undefined;
		ensure(
			!other || reason,
			"Give a reason. Whoever keeps the document sees it.",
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
			keeper: sql<
				string | null
			>`case when not ${documents.held} then ${offices.title} end`,
			readable: visibleVersion(actor),
		})
		.from(releases)
		.innerJoin(versions, eq(versions.id, releases.versionId))
		.innerJoin(documents, eq(documents.id, versions.documentId))
		.leftJoin(offices, eq(offices.id, documents.officeId))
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
	const unattended = sql<boolean>`(not ${documents.held} and ${documents.officeId} is not null and not exists(select 1 from ${offices} where ${offices.id}=${documents.officeId} and ${keeper} and ${held}))`;
	const where = and(
		allowed,
		library,
		input.office === "shared"
			? and(isNull(documents.officeId), eq(documents.held, false))
			: input.office === "held"
				? documents.held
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
			held: documents.held,
			author: user.name,
			unattended,
		})
		.from(documents)
		.innerJoin(versions, current)
		.innerJoin(user, eq(user.id, documents.createdBy))
		.leftJoin(offices, eq(offices.id, documents.officeId))
		.where(where)
		.orderBy(
			desc(unattended),
			desc(documents.held),
			asc(versions.name),
			asc(documents.id),
		)
		.limit(size)
		.offset(input.page * size);
	const [totals] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(documents)
		.innerJoin(versions, current)
		.where(where);
	// Evidence is counted, never named.
	const evidence = await db
		.select({ kind: documents.evidence, count: sql<number>`count(*)::int` })
		.from(documents)
		.where(and(allowed, documents.held, isNotNull(documents.evidence)))
		.groupBy(documents.evidence)
		.orderBy(documents.evidence);
	return { rows, total: totals.count, size, evidence };
}
// Evidence from before the upgrade opens only for the account that added it.
// An administrator can let it follow its records, one kind at a time.
export async function openEvidence(db: Database, actor: Actor, raw: unknown) {
	const { kind } = openEvidenceInput.parse(raw);
	return db.transaction(async (tx) => {
		ensure(
			await holdRight(tx, actor, "access.manage"),
			"Only an administrator can change who opens earlier evidence.",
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
			.select({
				id: documents.id,
				officeId: documents.officeId,
				held: documents.held,
			})
			.from(documents)
			.where(
				and(can(actor, "access.manage"), library, inArray(documents.id, ids)),
			)
			.orderBy(asc(documents.id))
			.for("update");
		ensure(
			rows.length === ids.length,
			"The list changed. Refresh and try again.",
		);
		const moved = rows.filter(
			(row) => row.held || row.officeId !== input.officeId,
		);
		for (const row of moved) {
			await tx
				.update(documents)
				.set({ officeId: input.officeId, held: false })
				.where(and(can(actor, "access.manage"), eq(documents.id, row.id)));
			await appendAuditEvent(tx, {
				actor: createAuditActor("user", actor.userId),
				action: "document.reassign",
				subject: createAuditSubject("document", row.id),
				metadata: {
					from: row.held ? null : row.officeId,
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
		.where(and(libraryVersion(actor), permission))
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
				>`case when ${managedVersion(actor)} and not ${documents.held} then (select ${offices.title} from ${offices} where ${offices.id}=${documents.officeId}) end`,
				held: sql<boolean>`(${managedVersion(actor)} and ${documents.held})`,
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
					>`case when ${managedVersion(actor)} then (select coalesce(closed_address,email) from "user" recipient where recipient.id=${releases.recipientId}) end`,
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
						libraryVersion(actor),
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
							libraryVersion(actor),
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
