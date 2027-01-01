// The tree as one reader sees it, and the addresses in it.
import { type Audience, widest } from "./audience";

export type Folder = {
	id: string;
	parentId: string | null;
	name: string;
	slug: string;
	audience: Audience;
	position: number;
	category: string;
};
export type Item = {
	id: string;
	folderId: string | null;
	name: string;
	slug: string;
	audience: Audience;
	// Homes that a Board document is shared with. Only for the board.
	homes?: number;
};
/** A folder in the tree of a reader. */
export type Place = {
	id: string;
	parentId: string | null;
	name: string;
	path: string;
	audience: Audience;
	category: string;
	// How many documents are in it and below it, by audience.
	holds: Record<Audience, number>;
	// How many are in the folder itself.
	documents: number;
};
export type Arranged = Omit<Item, "folderId"> & {
	place: string | null;
	path: string;
};

const none = (): Record<Audience, number> => ({
	board: 0,
	member: 0,
	public: 0,
});
/**
 * `hidden` are folders this reader may not know about. What they can open in
 * one of these moves up to the nearest folder they can see, and nothing else
 * tells of it. `all` keeps empty folders, which only the board sees.
 */
export function arrange(
	folders: Folder[],
	hidden: { id: string; parentId: string | null }[],
	items: Item[],
	all: boolean,
) {
	const seen = new Map(folders.map((folder) => [folder.id, folder]));
	const above = new Map(
		[...folders, ...hidden].map((folder) => [folder.id, folder.parentId]),
	);
	const nearest = (id: string | null): string | null => {
		for (let at = id, steps = 0; at && steps < 100; steps++) {
			if (seen.has(at)) return at;
			at = above.get(at) ?? null;
		}
		return null;
	};
	const top = none();
	const holds = new Map<string, Place["holds"]>();
	const direct = new Map<string, number>();
	for (const item of items) {
		let at = nearest(item.folderId);
		if (at) direct.set(at, (direct.get(at) ?? 0) + 1);
		top[item.audience]++;
		while (at) {
			const sum = holds.get(at) ?? none();
			sum[item.audience]++;
			holds.set(at, sum);
			at = nearest(above.get(at) ?? null);
		}
	}
	const taken = new Set<string>();
	// Two folders of the same name can meet where the one between is hidden.
	const address = (parent: string, slug: string) => {
		const path = parent ? `${parent}/${slug}` : slug;
		let free = path;
		for (let n = 2; taken.has(free); n++) free = `${path}-${n}`;
		taken.add(free);
		return free;
	};
	const beside = new Map<string | null, Folder[]>();
	for (const folder of folders) {
		if (!all && !holds.has(folder.id)) continue;
		const parent = nearest(folder.parentId);
		beside.set(parent, [...(beside.get(parent) ?? []), folder]);
	}
	const order = (a: Folder, b: Folder) =>
		a.position - b.position ||
		a.name.localeCompare(b.name, "en", { numeric: true }) ||
		(a.id < b.id ? -1 : 1);
	const tree: Place[] = [];
	const paths = new Map<string | null, string>([[null, ""]]);
	// Down the tree, in the order in which it is shown.
	const visit = (parent: string | null, path: string) => {
		for (const folder of (beside.get(parent) ?? []).sort(order)) {
			const place: Place = {
				id: folder.id,
				parentId: parent,
				name: folder.name,
				path: address(path, folder.slug),
				audience: folder.audience,
				category: folder.category,
				holds: holds.get(folder.id) ?? none(),
				documents: direct.get(folder.id) ?? 0,
			};
			paths.set(folder.id, place.path);
			tree.push(place);
			visit(folder.id, place.path);
		}
	};
	visit(null, "");
	const documents = [...items]
		.sort(
			(a, b) =>
				a.name.localeCompare(b.name, "en", { numeric: true }) ||
				(a.id < b.id ? -1 : 1),
		)
		// The folder it really is in stays here. It may be a hidden one.
		.map(({ folderId, ...item }): Arranged => {
			const place = nearest(folderId);
			return {
				...item,
				place,
				path: address(paths.get(place) ?? "", item.slug),
			};
		});
	return { tree, documents, holds: top };
}
export type Arrangement = ReturnType<typeof arrange>;
/** The widest audience of anything in a folder. */
export const holdsUpTo = (holds: Place["holds"]) =>
	widest((["member", "public"] as const).filter((a) => holds[a] > 0));
