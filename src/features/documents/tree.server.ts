import { and, asc, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
	documentAliases as aliases,
	documents,
	documentFolders as folders,
	documentReleases as releases,
	documentVersions as versions,
} from "#/db/schema";
import { type Actor, under } from "#/features/access/access-sql.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { type Arrangement, arrange, type Folder, type Item } from "./arrange";
import { treeInput } from "./input";
import { numbered, slugOf } from "./names";
import {
	audienceOf,
	boardMay,
	boardReads,
	editable,
	ensure,
	holdRight,
	nameOf,
	reaches,
	sharedVersion,
	treeVersion,
} from "./publications.server";

export type Database = NodePgDatabase<typeof import("#/db/schema")>;
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Reader = Actor | null;

const shown = {
	id: documents.id,
	folderId: documents.folderId,
	name: sql<string>`min(${nameOf})`,
	slug: documents.slug,
	audience: sql<Item["audience"]>`min(${audienceOf})`,
};
const items = (db: Database | Tx, where: SQL, board = false) =>
	db
		.select({
			...shown,
			// Only the board learns how many homes a document is shared with.
			homes: board
				? sql<number>`(select count(distinct one.property_id)::int from document_release one join document_version v on v.id=one.version_id
 where v.document_id=${documents.id} and one.audience='household' and one.published_at is not null and one.withdrawn_at is null)`
				: sql<number>`0`,
		})
		.from(documents)
		.innerJoin(versions, eq(versions.documentId, documents.id))
		.where(where)
		.groupBy(documents.id);
const named = (row: Omit<Item, "slug"> & { slug: string | null }): Item => ({
	...row,
	slug: row.slug ?? slugOf(row.name),
});

/** Folders and documents as this reader sees them, and no more of them. */
export async function readTree(db: Database | Tx, actor: Reader) {
	const [who] = await db
		.select({ board: actor ? boardReads(actor) : sql<boolean>`false` })
		.from(sql`(values(1)) as scope`);
	const board = who.board;
	const fields = {
		id: folders.id,
		parentId: folders.parentId,
		name: folders.name,
		slug: folders.slug,
		audience: folders.audience,
		position: folders.position,
		category: folders.category,
	};
	const open: Folder[] = await db
		.select(fields)
		.from(folders)
		.where(reaches(actor, folders.audience));
	// Only how the others hang together, to find the next folder above.
	const rest = board
		? []
		: await db
				.select({ id: folders.id, parentId: folders.parentId })
				.from(folders)
				.where(sql`not ${reaches(actor, folders.audience)}`);
	const rows = await items(db, treeVersion(actor), board);
	const tree = arrange(open, rest, rows.map(named), board);
	const shared = actor
		? arrange(
				[],
				rest,
				(await items(db, sharedVersion(actor))).map(named),
				false,
			).documents
		: [];
	return { ...tree, board, shared };
}
export type Tree = Awaited<ReturnType<typeof readTree>>;

/**
 * What an address leads to. First as the reader sees the tree, then by the real
 * folders and by earlier names and places. Without access the answer is the same
 * as for an address that never led anywhere.
 */
export async function findPlace(
	db: Database | Tx,
	tree: Arrangement,
	path: string,
): Promise<{ folderId: string | null; documentId?: string } | null> {
	const parts = path.split("/").filter(Boolean);
	const address = parts.join("/");
	if (!address) return { folderId: null };
	const folder = tree.tree.find((place) => place.path === address);
	if (folder) return { folderId: folder.id };
	const document = tree.documents.find((item) => item.path === address);
	if (document) return { folderId: document.place, documentId: document.id };
	if (parts.length > 50) return null;
	let at: string | null = null;
	for (const [index, slug] of parts.entries()) {
		const inside = (
			column: typeof folders.parentId | typeof aliases.parentId,
		) => (at ? eq(column, at) : isNull(column));
		const last = index === parts.length - 1;
		const [next] = await db
			.select({ id: folders.id })
			.from(folders)
			.where(and(inside(folders.parentId), eq(folders.slug, slug)));
		if (next) {
			at = next.id;
			continue;
		}
		const [item]: { id: string }[] = last
			? await db
					.select({ id: documents.id })
					.from(documents)
					.where(
						and(
							at ? eq(documents.folderId, at) : isNull(documents.folderId),
							eq(documents.slug, slug),
						),
					)
			: [];
		const [before]: { folderId: string | null; documentId: string | null }[] =
			item
				? []
				: await db
						.select({
							folderId: aliases.folderId,
							documentId: aliases.documentId,
						})
						.from(aliases)
						.where(and(inside(aliases.parentId), eq(aliases.slug, slug)));
		const id = item?.id ?? before?.documentId;
		if (id) {
			const found = last && tree.documents.find((row) => row.id === id);
			return found ? { folderId: found.place, documentId: id } : null;
		}
		if (!before?.folderId) return null;
		at = before.folderId;
	}
	return tree.tree.some((place) => place.id === at) ? { folderId: at } : null;
}

const beside = (
	column: typeof folders.parentId | typeof documents.folderId,
	id: string | null,
) => (id ? eq(column, id) : isNull(column));
async function taken(
	tx: Database | Tx,
	folderId: string | null,
	slug: string,
	except: string[] = [],
) {
	const [folder] = await tx
		.select({ id: folders.id })
		.from(folders)
		.where(and(beside(folders.parentId, folderId), eq(folders.slug, slug)));
	if (folder && !except.includes(folder.id)) return folder.id;
	const [document] = await tx
		.select({ id: documents.id })
		.from(documents)
		.where(and(beside(documents.folderId, folderId), eq(documents.slug, slug)));
	return document && !except.includes(document.id) ? document.id : null;
}
/** The first name that nothing in this folder has yet. */
export async function freeName(
	tx: Database | Tx,
	folderId: string | null,
	name: string,
) {
	for (let n = 1; ; n++) {
		const next = numbered(name, n);
		const slug = slugOf(next);
		if (!(await taken(tx, folderId, slug))) return { name: next, slug };
	}
}
/** The document that a file of this name would be a new version of. */
export async function sameName(
	tx: Database | Tx,
	actor: Actor,
	folderId: string | null,
	name: string,
) {
	const [row] = await tx
		.select({ id: documents.id })
		.from(documents)
		.where(
			and(
				beside(documents.folderId, folderId),
				eq(documents.slug, slugOf(name)),
				editable(actor),
			),
		);
	return row?.id;
}

// Something had this address before. The address of today goes first.
async function remember(
	tx: Tx,
	parentId: string | null,
	slug: string | null,
	target: { folderId: string } | { documentId: string },
) {
	if (!slug) return;
	await forget(tx, parentId, slug);
	await tx.insert(aliases).values({ parentId, slug, ...target });
}
const forget = (tx: Tx, parentId: string | null, slug: string) =>
	tx
		.delete(aliases)
		.where(
			and(
				parentId ? eq(aliases.parentId, parentId) : isNull(aliases.parentId),
				eq(aliases.slug, slug),
			),
		);

/** One change of the tree at a time, so that no folder ends up inside itself. */
export const lockTree = (tx: Tx) =>
	tx
		.select({
			id: folders.id,
			parentId: folders.parentId,
			name: folders.name,
			slug: folders.slug,
			audience: folders.audience,
			position: folders.position,
		})
		.from(folders)
		.orderBy(asc(folders.id))
		.for("update");
const deepest = 12;
const inUse = (name: string) =>
	`There is already something called “${name}” in that folder. Give one of them another name first.`;

/**
 * New, renamed, moved and removed folders, renamed and moved documents and the
 * dates and category of a version. None of these changes who can open anything.
 */
export async function changeTree(db: Database, actor: Actor, raw: unknown) {
	const input = treeInput.parse(raw);
	return db.transaction(async (tx) => {
		const allowed = "You cannot change the library as you act now.";
		ensure(await holdRight(tx, actor, "documents.correct"), allowed);
		const acting = under(actor, "documents.correct").officeId ?? null;
		const log = (
			type: "document" | "document-folder",
			id: string,
			action: string,
			metadata: Record<string, unknown> = {},
		) =>
			appendAuditEvent(tx, {
				actor: createAuditActor("user", actor.userId),
				action: `${type}.${action}`,
				subject: createAuditSubject(type, id),
				metadata: { ...metadata, officeId: acting },
			});
		if (input.action === "details") {
			const { versionId, category, effectiveOn, expiresOn, remindOn } = input;
			const [version] = await tx
				.select({
					documentId: documents.id,
					category: versions.category,
					effectiveOn: versions.effectiveOn,
					expiresOn: versions.expiresOn,
					remindOn: versions.remindOn,
					released: sql<boolean>`exists(select 1 from ${releases} where ${releases.versionId}=${versions.id} and ${releases.publishedAt} is not null and ${releases.withdrawnAt} is null)`,
				})
				.from(versions)
				.innerJoin(documents, eq(documents.id, versions.documentId))
				.where(and(eq(versions.id, versionId), editable(actor)))
				.for("update", { of: documents });
			ensure(version, allowed);
			const dates =
				version.effectiveOn !== effectiveOn || version.expiresOn !== expiresOn;
			ensure(
				!dates || !version.released,
				"These dates decide who can open a version that is released. Set it to Board first, or add a new version with other dates.",
			);
			await tx
				.update(versions)
				.set({
					category,
					effectiveOn,
					expiresOn,
					remindOn,
					...(version.remindOn === remindOn ? {} : { remindedAt: null }),
				})
				.where(eq(versions.id, versionId));
			await log("document", version.documentId, "details", {
				versionId,
				from: {
					category: version.category,
					effectiveOn: version.effectiveOn,
					expiresOn: version.expiresOn,
					remindOn: version.remindOn,
				},
				to: { category, effectiveOn, expiresOn, remindOn },
			});
			return version.documentId;
		}
		const tree = await lockTree(tx);
		const folder = (id: string | null) => tree.find((row) => row.id === id);
		const known = (id: string | null) =>
			ensure(!id || folder(id), "That folder is gone. Refresh the page.");
		// Folders belong to the board. A committee changes its own documents.
		const [rights] = await tx
			.select({ board: boardMay(actor, "documents.correct") })
			.from(sql`(values(1)) as scope`);
		const board = () =>
			ensure(rights.board, "Only the board can change folders.");
		const depth = (id: string | null) => {
			let n = 0;
			for (let at = folder(id); at && n < 100; at = folder(at.parentId)) n++;
			return n;
		};
		const below = (id: string): number =>
			1 +
			Math.max(
				0,
				...tree
					.filter((row) => row.parentId === id)
					.map((row) => below(row.id)),
			);
		const rename = async (
			row: { id: string; parentId: string | null; slug: string | null },
			to: string | null,
			name: string,
			kind: "document" | "document-folder",
		) => {
			const slug = slugOf(name);
			ensure(!(await taken(tx, to, slug, [row.id])), inUse(name));
			const moved = row.parentId !== to;
			if (moved || row.slug !== slug) {
				await remember(
					tx,
					row.parentId,
					row.slug,
					kind === "document" ? { documentId: row.id } : { folderId: row.id },
				);
				await forget(tx, to, slug);
			}
			if (kind === "document")
				await tx
					.update(documents)
					.set({ folderId: to, name, slug })
					.where(and(eq(documents.id, row.id), editable(actor)));
			else
				await tx
					.update(folders)
					.set({ parentId: to, name, slug, updatedAt: sql`now()` })
					.where(
						and(eq(folders.id, row.id), boardMay(actor, "documents.correct")),
					);
			await log(
				kind,
				row.id,
				moved ? "move" : "rename",
				moved ? { from: row.parentId, to } : {},
			);
		};
		const files = (ids: string[]) =>
			tx
				.select({
					id: documents.id,
					parentId: documents.folderId,
					slug: documents.slug,
					name: sql<string>`coalesce(${documents.name},(select newest.name from document_version newest where newest.document_id=${documents.id} order by newest.version desc limit 1))`,
				})
				.from(documents)
				.where(and(inArray(documents.id, ids), editable(actor)))
				.orderBy(asc(documents.id))
				.for("update", { of: documents });
		switch (input.action) {
			case "create": {
				board();
				known(input.parentId);
				ensure(
					depth(input.parentId) < deepest,
					"Folders go no deeper than this.",
				);
				const slug = slugOf(input.name);
				ensure(!(await taken(tx, input.parentId, slug)), inUse(input.name));
				const around = tree.filter((row) => row.parentId === input.parentId);
				// Selected rather than given as values, so that the right is part of it.
				const { rows } = await tx.execute<{ id: string }>(
					sql`insert into document_folder(parent_id,name,slug,position,category,created_by)
 select ${input.parentId}::uuid,${input.name},${slug},${Math.max(0, ...around.map((row) => row.position)) + 1},
 coalesce((select above.category from document_folder above where above.id=${input.parentId}::uuid),'other'),${actor.userId}
 where ${boardMay(actor, "documents.correct")} returning id`,
				);
				ensure(rows[0], allowed);
				await forget(tx, input.parentId, slug);
				await log("document-folder", rows[0].id, "create", {
					parentId: input.parentId,
				});
				return rows[0].id;
			}
			case "rename": {
				const row = folder(input.id);
				if (row) {
					board();
					await rename(row, row.parentId, input.name, "document-folder");
				} else {
					const [file] = await files([input.id]);
					ensure(file, allowed);
					await rename(file, file.parentId, input.name, "document");
				}
				return input.id;
			}
			case "move": {
				const { to } = input;
				known(to);
				const folderIds = [...new Set(input.folderIds)];
				const documentIds = [...new Set(input.documentIds)];
				if (folderIds.length) board();
				for (const id of folderIds) {
					const row = folder(id);
					ensure(row, "That folder is gone. Refresh the page.");
					if (row.parentId === to) continue;
					for (let at = folder(to); at; at = folder(at.parentId))
						ensure(at.id !== id, "A folder cannot go into itself.");
					ensure(
						depth(to) + below(id) <= deepest,
						"Folders go no deeper than this.",
					);
					await rename(row, to, row.name, "document-folder");
					row.parentId = to;
				}
				const rows = documentIds.length ? await files(documentIds) : [];
				ensure(rows.length === documentIds.length, allowed);
				for (const row of rows)
					if (row.parentId !== to) await rename(row, to, row.name, "document");
				return to;
			}
			case "order": {
				board();
				const row = folder(input.id);
				ensure(row, "That folder is gone. Refresh the page.");
				const around = tree
					.filter((other) => other.parentId === row.parentId)
					.sort(
						(a, b) =>
							a.position - b.position ||
							a.name.localeCompare(b.name, "en", { numeric: true }),
					);
				const at = around.indexOf(row);
				const next = at + (input.down ? 1 : -1);
				if (!around[next]) return row.id;
				around.splice(at, 1);
				around.splice(next, 0, row);
				for (const [index, { id, position }] of around.entries())
					if (position !== index + 1)
						await tx
							.update(folders)
							.set({ position: index + 1 })
							.where(
								and(eq(folders.id, id), boardMay(actor, "documents.correct")),
							);
				await log("document-folder", row.id, "order", { down: input.down });
				return row.id;
			}
			case "remove": {
				board();
				const row = folder(input.id);
				ensure(row, "That folder is gone. Refresh the page.");
				const [file] = await tx
					.select({ id: documents.id })
					.from(documents)
					.where(eq(documents.folderId, row.id))
					.limit(1);
				ensure(
					!file && !tree.some((other) => other.parentId === row.id),
					"Move what is in this folder somewhere else first. Only an empty folder can be removed.",
				);
				await tx
					.delete(folders)
					.where(
						and(eq(folders.id, row.id), boardMay(actor, "documents.correct")),
					);
				await log("document-folder", row.id, "remove", {
					parentId: row.parentId,
				});
				return row.parentId;
			}
		}
	});
}
