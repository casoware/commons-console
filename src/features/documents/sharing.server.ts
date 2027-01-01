import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import {
	documents,
	documentFolders as folders,
	documentReleases as releases,
	documentVersions as versions,
} from "#/db/schema";
import { type Actor, under } from "#/features/access/access-sql.server";
import { today } from "#/features/properties/access.server";
import {
	type AuditEventInput,
	appendAuditEvents,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { type Audience, widens } from "./audience";
import { audienceInput, homesInput, shareInput } from "./input";
import {
	audienceOf,
	boardMay,
	ensure,
	holdRight,
	nameOf,
	publishable,
	soldSince,
} from "./publications.server";
import { type Database, lockTree, type Tx } from "./tree.server";

const refused = "You cannot change who opens documents as you act now.";
const changed =
	"Something in the library changed in the meantime. Look at this again before you confirm.";
const inForce = and(
	sql`${releases.publishedAt} is not null`,
	isNull(releases.withdrawnAt),
);

type Plan = {
	id: string;
	name: string;
	from: Audience;
	to: Audience;
	// The version that opens, and whether a newer one stays with the board.
	versionId: string;
	version: number;
	draft: boolean;
	// Outside its dates nobody but the board can open it, whatever the audience.
	later: boolean;
};
// What a change of audience would do. The same for the review and the change.
async function plan(tx: Tx, actor: Actor, raw: unknown) {
	const input = audienceInput.parse(raw);
	const { audience: to, folderId, inside } = input;
	ensure(await holdRight(tx, actor, "documents.publish"), refused);
	// The same order everywhere: folders first, then documents, each by ID.
	const tree = await lockTree(tx);
	const folder = tree.find((row) => row.id === folderId);
	if (folderId) {
		const [rights] = await tx
			.select({ board: boardMay(actor, "documents.publish") })
			.from(sql`(values(1)) as scope`);
		ensure(rights.board, "Only the board can change who sees a folder.");
		ensure(folder, "That folder is gone. Refresh the page.");
	}
	// With a folder go the folders in it that have its audience, and what is in
	// these. A folder that somebody set apart stays as it is, with all it holds.
	const along = folder ? [folder] : [];
	if (inside)
		for (const above of along)
			along.push(
				...tree.filter(
					(row) => row.parentId === above.id && row.audience === above.audience,
				),
			);
	const where: SQL | undefined = folder
		? and(
				inArray(
					documents.folderId,
					along.map((row) => row.id),
				),
				sql`${audienceOf}=${folder.audience}`,
			)
		: inArray(documents.id, input.documentIds);
	const locked =
		folder && !inside
			? []
			: await tx
					.select({ id: documents.id, audience: audienceOf })
					.from(documents)
					.where(and(where, publishable(actor)))
					.orderBy(asc(documents.id))
					.for("update", { of: documents });
	ensure(folder || locked.length === input.documentIds.length, refused);
	const moving = locked.filter((row) => row.audience !== to);
	const rows: Plan[] = [];
	if (moving.length) {
		const all = await tx
			.select({
				id: documents.id,
				name: nameOf,
				versionId: versions.id,
				version: versions.version,
				newest: sql<boolean>`${versions.version}=${documents.currentVersion}`,
				released: sql<boolean>`exists(select 1 from ${releases} where ${releases.versionId}=${versions.id} and ${inForce} and ${releases.audience} in ('public','member'))`,
				later: sql<boolean>`not ((${versions.effectiveOn} is null or ${versions.effectiveOn}<=${today}) and (${versions.expiresOn} is null or ${versions.expiresOn}>${today}))`,
			})
			.from(versions)
			.innerJoin(documents, eq(documents.id, versions.documentId))
			.where(
				inArray(
					documents.id,
					moving.map((row) => row.id),
				),
			)
			.orderBy(asc(nameOf), asc(documents.id), sql`${versions.version} desc`);
		for (const { id, audience } of moving) {
			const own = all.filter((row) => row.id === id);
			// What members can open already, or else the newest version. A draft that
			// waits behind a release does not go out with it.
			const version = own.find((row) => row.released) ?? own[0];
			rows.push({
				id,
				name: version.name,
				from: audience,
				to,
				versionId: version.versionId,
				version: version.version,
				draft: !version.newest,
				later: version.later,
			});
		}
		rows.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
	}
	const changing = along.filter((row) => row.audience !== to);
	const digest = createHash("sha256")
		.update(
			JSON.stringify([
				to,
				changing.map((row) => [row.id, row.audience]),
				rows.map((row) => [row.id, row.from, row.versionId]).sort(),
			]),
		)
		.digest("hex");
	return { input, folder, folders: changing, rows, digest };
}

const acting = (actor: Actor) =>
	under(actor, "documents.publish").officeId ?? null;
type Target = Pick<
	typeof releases.$inferInsert,
	"versionId" | "audience" | "propertyId"
>;
// Approval and publication by the same person, in one step.
async function open(
	tx: Tx,
	actor: Actor,
	targets: (Target & { documentId: string })[],
	events: AuditEventInput[],
) {
	if (!targets.length) return;
	const officeId = acting(actor);
	const rows = await tx
		.insert(releases)
		.values(
			targets.map(({ documentId: _, ...target }) => ({
				...target,
				approvedBy: actor.userId,
				approvedOfficeId: officeId,
				publishedAt: sql`now()`,
				publishedBy: actor.userId,
				publishedOfficeId: officeId,
			})),
		)
		.returning({
			id: releases.id,
			versionId: releases.versionId,
			audience: releases.audience,
			propertyId: releases.propertyId,
		});
	for (const row of rows)
		events.push({
			actor: createAuditActor("user", actor.userId),
			action: "document.publish",
			subject: createAuditSubject("document-release", row.id),
			metadata: {
				documentId:
					targets.find((target) => target.versionId === row.versionId)
						?.documentId ?? null,
				versionId: row.versionId,
				audience: row.audience,
				...(row.propertyId ? { propertyId: row.propertyId } : {}),
				officeId,
			},
		});
}
async function close(
	tx: Tx,
	actor: Actor,
	where: SQL | undefined,
	events: AuditEventInput[],
) {
	const officeId = acting(actor);
	const rows = await tx
		.update(releases)
		.set({
			withdrawnAt: sql`now()`,
			withdrawnBy: actor.userId,
			withdrawnOfficeId: officeId,
		})
		.where(
			and(
				isNull(releases.withdrawnAt),
				where,
				sql`${releases.versionId} in (select mine.id from document_version mine join ${documents} on ${documents.id}=mine.document_id where ${publishable(actor)})`,
			),
		)
		.returning({
			id: releases.id,
			versionId: releases.versionId,
			audience: releases.audience,
			propertyId: releases.propertyId,
		});
	for (const row of rows)
		events.push({
			actor: createAuditActor("user", actor.userId),
			action: "document.withdraw",
			subject: createAuditSubject("document-release", row.id),
			metadata: {
				versionId: row.versionId,
				audience: row.audience,
				...(row.propertyId ? { propertyId: row.propertyId } : {}),
				officeId,
			},
		});
	return rows;
}

/** What the change would open or close. It changes nothing. */
export async function reviewAudience(db: Database, actor: Actor, raw: unknown) {
	return db.transaction(async (tx) => {
		const { folder, folders: along, rows, digest } = await plan(tx, actor, raw);
		const opens = rows.filter((row) => widens(row.from, row.to));
		return {
			digest,
			folder: folder ? { name: folder.name, from: folder.audience } : null,
			folders: along.filter((row) => row.id !== folder?.id).length,
			opens: opens.length,
			closes: rows.length - opens.length,
			documents: rows
				.slice(0, 200)
				.map(({ name, version, draft, later, from }) => ({
					name,
					version,
					draft,
					later,
					from,
				})),
		};
	});
}
/**
 * The only way in which a document opens to more people, apart from `share`. It
 * needs the digest of the review, so nobody opens more than they were shown.
 */
export async function changeAudience(db: Database, actor: Actor, raw: unknown) {
	return db.transaction(async (tx) => {
		const {
			input,
			folder,
			folders: along,
			rows,
			digest,
		} = await plan(tx, actor, raw);
		ensure(input.digest === digest, changed);
		const { audience: to } = input;
		const events: AuditEventInput[] = [];
		const ids = rows.map((row) => row.id);
		const ofThese = sql`${releases.versionId} in (select v.id from document_version v where v.document_id in (${
			ids.length
				? sql.join(
						ids.map((id) => sql`${id}::uuid`),
						sql`,`,
					)
				: sql`null`
		}))`;
		// What has to stay open to members is opened first, then the rest closes.
		const open_ = async (audience: "public" | "member") => {
			const there = ids.length
				? await tx
						.select({ id: releases.versionId })
						.from(releases)
						.where(and(ofThese, inForce, eq(releases.audience, audience)))
				: [];
			await open(
				tx,
				actor,
				rows
					.filter((row) => !there.some((one) => one.id === row.versionId))
					.map((row) => ({
						documentId: row.id,
						versionId: row.versionId,
						audience,
					})),
				events,
			);
		};
		if (to !== "board") await open_(to);
		if (to !== "public" && ids.length)
			await close(
				tx,
				actor,
				and(
					ofThese,
					inForce,
					to === "board"
						? inArray(releases.audience, ["public", "member"])
						: eq(releases.audience, "public"),
				),
				events,
			);
		for (const row of along) {
			await tx
				.update(folders)
				.set({ audience: to, updatedAt: sql`now()` })
				.where(
					and(eq(folders.id, row.id), boardMay(actor, "documents.publish")),
				);
			events.push({
				actor: createAuditActor("user", actor.userId),
				action: "document-folder.audience",
				subject: createAuditSubject("document-folder", row.id),
				metadata: {
					from: row.audience,
					to,
					documents: row.id === folder?.id ? rows.length : 0,
					officeId: acting(actor),
				},
			});
		}
		await appendAuditEvents(tx, events);
		return rows.length;
	});
}

// Who an approved home lets in, counted and never named.
const people = sql<number>`(select count(distinct approval.user_id)::int from home_invitation approval
 join property_relationship link on link.id=approval.relationship_id
 join access_grant seat on seat.user_id=approval.user_id and seat.property_id=link.property_id::text and seat.action='documents.view'
 and seat.revoked_at is null and seat.starts_at<=now() and (seat.ends_at is null or seat.ends_at>now())
 where link.property_id=home.id and approval.approved_at is not null and approval.revoked_at is null
 and link.starts_on<=${today} and (link.ends_on is null or link.ends_on>${today}))`;
/** Homes to share a document with, for somebody who may share one. */
export async function findHomes(db: Database, actor: Actor, raw: unknown) {
	const { query } = homesInput.parse(raw);
	const { rows } = await db.execute<{
		id: string;
		address: string;
		people: number;
	}>(sql`select home.id,home.street_address as address,${people} as people from property home
 where home.status='active' and ${boardMay(actor, "documents.publish")} and strpos(lower(home.street_address),lower(${query}))>0
 order by nullif(regexp_replace(home.street_address,'\\D.*$',''),'')::numeric nulls last,home.street_address limit 30`);
	return rows;
}

/**
 * One document for one home. It gives the folder no audience and the home
 * nothing else, and it can be taken back.
 */
export async function share(db: Database, actor: Actor, raw: unknown) {
	const input = shareInput.parse(raw);
	return db.transaction(async (tx) => {
		ensure(await holdRight(tx, actor, "documents.publish"), refused);
		const events: AuditEventInput[] = [];
		const document = async (where: SQL | undefined) => {
			const [row] = await tx
				.select({
					id: documents.id,
					current: documents.currentVersion,
					audience: audienceOf,
				})
				.from(documents)
				.where(and(where, publishable(actor)))
				.for("update", { of: documents });
			ensure(row, refused);
			return row;
		};
		const ofVersion = (id: string) =>
			sql`${documents.id}=(select v.document_id from document_version v where v.id=${id}::uuid)`;
		const isNewest = async (versionId: string, current: number) => {
			const [row] = await tx
				.select({ version: versions.version })
				.from(versions)
				.where(eq(versions.id, versionId));
			ensure(row?.version === current, changed);
		};
		const ofDocument = (id: string) =>
			sql`${releases.versionId} in (select v.id from document_version v where v.document_id=${id}::uuid)`;
		switch (input.action) {
			case "share": {
				const row = await document(ofVersion(input.versionId));
				await isNewest(input.versionId, row.current);
				ensure(
					row.audience === "board",
					"Members can already open this document. Only a Board document is shared with single homes.",
				);
				const { rows: homes } = await tx.execute(
					sql`select 1 from property home where home.id=${input.propertyId}::uuid and home.status='active' for share`,
				);
				ensure(homes.length, "That home is not in use. Choose another one.");
				const [there] = await tx
					.select({ id: releases.id })
					.from(releases)
					.where(
						and(
							eq(releases.versionId, input.versionId),
							eq(releases.propertyId, input.propertyId),
							inForce,
							// A share from before a sale reaches nobody any more.
							sql`not ${soldSince}`,
						),
					);
				ensure(!there, "This home can already open this version.");
				await open(
					tx,
					actor,
					[
						{
							documentId: row.id,
							versionId: input.versionId,
							audience: "household",
							propertyId: input.propertyId,
						},
					],
					events,
				);
				break;
			}
			case "revoke": {
				const row = await document(eq(documents.id, input.documentId));
				const ended = await close(
					tx,
					actor,
					and(
						ofDocument(row.id),
						eq(releases.audience, "household"),
						eq(releases.propertyId, input.propertyId),
					),
					events,
				);
				ensure(ended.length, "This home cannot open the document any more.");
				break;
			}
			case "renew": {
				const row = await document(ofVersion(input.versionId));
				await isNewest(input.versionId, row.current);
				const before = await tx
					.select({
						id: releases.id,
						versionId: releases.versionId,
						audience: releases.audience,
						propertyId: releases.propertyId,
					})
					.from(releases)
					.where(
						and(
							ofDocument(row.id),
							inForce,
							inArray(releases.audience, ["public", "member", "household"]),
							sql`not ${soldSince}`,
						),
					);
				const earlier = before.filter((r) => r.versionId !== input.versionId);
				ensure(
					JSON.stringify(earlier.map((r) => r.id).sort()) ===
						JSON.stringify([...input.releaseIds].sort()),
					changed,
				);
				const key = (r: (typeof before)[number]) =>
					`${r.audience} ${r.propertyId}`;
				const there = new Set(
					before.filter((r) => r.versionId === input.versionId).map(key),
				);
				const fresh = earlier.filter((r) => {
					if (there.has(key(r))) return false;
					there.add(key(r));
					return true;
				});
				ensure(fresh.length, "This version is open to them already.");
				await open(
					tx,
					actor,
					fresh.map(({ audience, propertyId }) => ({
						documentId: row.id,
						versionId: input.versionId,
						audience,
						propertyId,
					})),
					events,
				);
				break;
			}
			case "publish":
			case "withdraw": {
				const [release] = await tx
					.select({ versionId: releases.versionId })
					.from(releases)
					.where(eq(releases.id, input.releaseId));
				ensure(release, refused);
				await document(ofVersion(release.versionId));
				if (input.action === "withdraw") {
					const ended = await close(
						tx,
						actor,
						eq(releases.id, input.releaseId),
						events,
					);
					ensure(
						ended.length,
						"This release changed. Refresh to see its status.",
					);
					break;
				}
				const officeId = acting(actor);
				const [done] = await tx
					.update(releases)
					.set({
						publishedAt: sql`now()`,
						publishedBy: actor.userId,
						publishedOfficeId: officeId,
					})
					.where(
						and(
							eq(releases.id, input.releaseId),
							isNull(releases.publishedAt),
							isNull(releases.withdrawnAt),
						),
					)
					.returning({ id: releases.id, audience: releases.audience });
				ensure(done, "This release changed. Refresh to see its status.");
				events.push({
					actor: createAuditActor("user", actor.userId),
					action: "document.publish",
					subject: createAuditSubject("document-release", done.id),
					metadata: {
						versionId: release.versionId,
						audience: done.audience,
						officeId,
					},
				});
			}
		}
		await appendAuditEvents(tx, events);
	});
}
