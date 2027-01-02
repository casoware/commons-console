import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
	auditEvents,
	documentFolders,
	documents,
	documentVersions,
	user,
} from "#/db/schema";
import { type Actor, can } from "#/features/access/access-sql.server";
import { filePath } from "../references/kinds";
import { referencesIn } from "../references/references.server";
import { browseInput } from "./input";
import { fileAddress } from "./names";
import {
	countDue,
	type LibraryRow,
	libraryVersion,
	listLibrary,
	managedVersion,
} from "./publications.server";
import { type Database, findPlace, readTree, type Tree } from "./tree.server";

const size = 200;
// The best matches of a search. More of them call for another word.
const matches = 100;
type Reader = Actor | null;

// What this person may do in the library. The server asks again each time.
async function rightsOf(db: Database, actor: Reader, held: Tree["held"]) {
	const { superuser, board: _, ...rights } = held;
	if (!actor || !superuser) return { ...rights, evidence: [] };
	// Files from before evidence followed its record. Counted, never named.
	const evidence = await db
		.select({ kind: documents.evidence, count: sql<number>`count(*)::int` })
		.from(documents)
		.where(
			and(
				can(actor, "access.manage"),
				documents.held,
				isNotNull(documents.evidence),
			),
		)
		.groupBy(documents.evidence)
		.orderBy(documents.evidence);
	return { ...rights, evidence };
}

/** The moves and new names of a document, for those who manage it. */
async function changesOf(db: Database, actor: Actor, documentId: string) {
	const rows = await db
		.select({
			id: auditEvents.id,
			at: auditEvents.createdAt,
			action: auditEvents.action,
			metadata: auditEvents.metadata,
			person: user.name,
		})
		.from(auditEvents)
		.leftJoin(user, eq(user.id, auditEvents.actorId))
		.where(
			and(
				eq(auditEvents.subjectType, "document"),
				eq(auditEvents.subjectId, documentId),
				inArray(auditEvents.action, [
					"document.move",
					"document.rename",
					"document.details",
				]),
				sql`exists(select 1 from document_version v where v.document_id=${documentId}::uuid and v.id in (select "document_version".id from "document_version" where ${managedVersion(actor)}))`,
			),
		)
		.orderBy(desc(auditEvents.createdAt))
		.limit(50);
	const folders = rows.length
		? await db
				.select({ id: documentFolders.id, name: documentFolders.name })
				.from(documentFolders)
		: [];
	const folder = (id: unknown) =>
		id === null
			? "the top of the library"
			: (folders.find((row) => row.id === id)?.name ?? "a folder that is gone");
	return rows.map(({ id, at, action, person, metadata }) => ({
		id,
		at: at.toISOString(),
		person,
		text:
			action === "document.move"
				? `Moved from ${folder(metadata?.from)} to ${folder(metadata?.to)}`
				: action === "document.rename"
					? "Given another name"
					: "Kind of record, dates or reminder changed",
	}));
}

/** One page of the library for this reader: the tree, a list and a document. */
export async function browse(db: Database, actor: Reader, raw: unknown) {
	const input = browseInput.parse(raw);
	const { held, ...tree } = await readTree(db, actor);
	const rights = await rightsOf(db, actor, held);
	const { view, q, page } = input;
	const places =
		view === "shared" ? { ...tree, tree: [], documents: tree.shared } : tree;
	const at = await findPlace(db, places, input.path, input.open);
	// Where a row is. One that is only shared with a home is in no folder.
	const addressed = (row: LibraryRow) => {
		const one = ({ id }: { id: string }) => id === row.documentId;
		const kept = tree.documents.find(one);
		const item = view === "shared" || !kept ? tree.shared.find(one) : kept;
		return {
			...row,
			path: item?.path ?? "",
			folderId: item?.place ?? null,
			homes: item?.homes ?? 0,
			shared: !!item && item !== kept,
		};
	};
	const pick = (items: Tree["documents"]) =>
		listed(
			db,
			actor,
			items.slice((page - 1) * size, page * size).map((item) => item.id),
			items.length,
		);
	// A document by its address is open beside the folder it is in.
	const found =
		q || (view && view !== "shared")
			? q
				? await listLibrary(db, actor, { page: 0, query: q }, false, {
						size: matches,
					})
				: view === "due"
					? await listLibrary(db, actor, { page: page - 1, due: true }, false, {
							size,
						})
					: view === "open"
						? await pick(
								tree.documents.filter(
									(item) => item.audience !== "board" || !!item.homes,
								),
							)
						: null
			: at
				? await pick(
						places.documents.filter((item) => item.place === at.folderId),
					)
				: null;
	const checklist =
		actor && view === "checklist"
			? (await listLibrary(db, actor, { page: 0 }, false, { checklist: true }))
					.checklist
			: [];
	const versions = at?.documentId
		? await listLibrary(
				db,
				actor,
				{ page: 0, documentId: at.documentId },
				false,
				{
					size: 200,
				},
			)
		: null;
	const open =
		versions?.rows[0] && at?.documentId
			? {
					id: at.documentId,
					...addressed(versions.rows[0]),
					versions: versions.rows,
					changes:
						actor && versions.rows[0].managed
							? await changesOf(db, actor, at.documentId)
							: [],
				}
			: null;
	const dueCount = actor && tree.board ? await countDue(db, actor) : 0;
	return {
		tree: tree.tree,
		holds: tree.holds,
		top: tree.documents.filter((item) => item.place === null).length,
		board: tree.board,
		rights,
		shared: tree.shared.length,
		due: dueCount,
		// Null when the address leads to nothing this reader may know of.
		at: at && { folderId: at.folderId },
		// Where this reader has it, which can differ from what was asked.
		path:
			open?.path ??
			tree.tree.find((place) => place.id === at?.folderId)?.path ??
			"",
		rows: (found?.rows ?? []).map(addressed),
		total: found?.total ?? 0,
		more: !q && !!found && page * size < found.total,
		size,
		checklist,
		open,
	};
}
export type LibraryPage = Awaited<ReturnType<typeof browse>>;
export type LibraryItem = LibraryPage["rows"][number];
export type OpenDocument = NonNullable<LibraryPage["open"]>;

// The documents of a place in its order. The rows are read with the rights of
// the reader again, so a list of IDs opens nothing.
async function listed(
	db: Database,
	actor: Reader,
	ids: string[],
	total: number,
) {
	if (!ids.length) return { rows: [], total };
	const { rows } = await listLibrary(db, actor, { page: 0 }, false, {
		ids,
		size: ids.length,
	});
	return {
		rows: rows.sort(
			(a, b) => ids.indexOf(a.documentId) - ids.indexOf(b.documentId),
		),
		total,
	};
}

/** Everything in the library that somebody can open, as a list to keep. */
export async function exportIndex(db: Database, actor: Actor) {
	const tree = await readTree(db, actor);
	const { rows } = await listLibrary(db, actor, { page: 0 }, true, {
		size: 5000,
	});
	return rows.map((row) => ({
		path:
			tree.documents.find((item) => item.id === row.documentId)?.path ?? null,
		name: row.name,
		file: row.fileName,
		version: row.version,
		category: row.category,
		audience: row.audience,
		bytes: row.byteCount,
		added: row.createdAt,
		addedBy: row.author,
		effectiveOn: row.effectiveOn,
		expiresOn: row.expiresOn,
		remindOn: row.remindOn,
	}));
}

/**
 * The addresses of these files of the library, for somebody who may open them.
 * A file that the tree of this reader does not have goes by its reference.
 */
export async function fileLinks(
	db: Database,
	actor: Reader,
	versions: (string | null)[],
) {
	const ids = versions.filter((id) => id !== null);
	const [tree, rows, references] = ids.length
		? await Promise.all([
				readTree(db, actor),
				db
					.select({
						id: documentVersions.id,
						documentId: documentVersions.documentId,
						version: documentVersions.version,
					})
					.from(documentVersions)
					.where(inArray(documentVersions.id, ids)),
				referencesIn(db, ids),
			])
		: [];
	return (id: string) => {
		const row = rows?.find((one) => one.id === id);
		const item = [...(tree?.documents ?? []), ...(tree?.shared ?? [])].find(
			(one) => one.id === row?.documentId,
		);
		return item && row
			? fileAddress(item.path, row.version)
			: filePath("documents", references?.[id] ?? "");
	};
}
/** The version behind an address of a file, for somebody who may open it. */
export async function versionAt(
	db: Database,
	actor: Reader,
	path: string,
	version?: number,
) {
	const tree = await readTree(db, actor);
	const at =
		(await findPlace(db, tree, path)) ??
		(await findPlace(db, { ...tree, tree: [], documents: tree.shared }, path));
	const shared = tree.shared.find((item) => item.path === path);
	const documentId = at?.documentId ?? shared?.id;
	if (!documentId) return null;
	// The newest this reader has, or the one that was asked for.
	const [row] = await db
		.select({ id: documentVersions.id })
		.from(documentVersions)
		.where(
			and(
				eq(documentVersions.documentId, documentId),
				version ? eq(documentVersions.version, version) : undefined,
				libraryVersion(actor),
			),
		)
		.orderBy(desc(documentVersions.version))
		.limit(1);
	return row?.id ?? null;
}
/** Public documents by folder, in the order of the tree, for the website. */
export async function publicShelves(db: Database) {
	const tree = await readTree(db, null);
	const { rows } = await listed(
		db,
		null,
		tree.documents.map((item) => item.id),
		0,
	);
	const shelf = (place: string | null) =>
		tree.documents
			.filter((item) => item.place === place)
			.flatMap((item) => {
				const row = rows.find((one) => one.documentId === item.id);
				return row ? [{ ...row, path: item.path }] : [];
			});
	const title = (id: string): string => {
		const place = tree.tree.find((one) => one.id === id);
		if (!place) return "";
		return place.parentId
			? `${title(place.parentId)}, ${place.name}`
			: place.name;
	};
	return [
		...tree.tree.map((place) => ({
			name: title(place.id),
			path: place.path,
			rows: shelf(place.id),
		})),
		{ name: "Other documents", path: "", rows: shelf(null) },
	].filter((one) => one.rows.length);
}
