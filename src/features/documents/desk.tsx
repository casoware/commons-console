// What the parts of the library share: the page, the right to change it, what
// is being dragged and which window is open.
import {
	keepPreviousData,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
	createContext,
	type DragEvent,
	use,
	useEffect,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { refuse } from "#/components/dialog";
import { at, browseOf, type LibrarySearch } from "./address";
import { type Audience, audienceWords } from "./audience";
import type { LibraryItem, LibraryPage } from "./browse.server";
import {
	browseLibrary,
	changeLibrary,
	shareDocument,
} from "./documents.functions";
import type { AudienceInput, ShareInput, TreeInput } from "./input";
import { count } from "./styles";
import { useUploads } from "./upload";

export type Place = LibraryPage["tree"][number];
/** Folders and documents that somebody moves together. */
export type Load = { folders: Place[]; documents: LibraryItem[] };
export type Window =
	| { kind: "create"; parentId: string | null }
	| { kind: "rename"; id: string; name: string; folder: boolean }
	| { kind: "move"; load: Load }
	| { kind: "remove"; folder: Place }
	| {
			kind: "audience";
			to: Audience;
			what: Pick<AudienceInput, "documentIds" | "folderId">;
	  };
const loadOf = ({ folders, documents }: Load) =>
	folders.length && documents.length
		? count(folders.length + documents.length, "item")
		: folders.length
			? count(folders.length, "folder")
			: count(documents.length, "document");

export function useLibrary(
	scope: string,
	path: string | undefined,
	search: LibrarySearch,
) {
	const client = useQueryClient();
	const navigate = useNavigate();
	const [window, open] = useState<Window>();
	const [dragging, drag] = useState<Load>();
	const input = browseOf(path, search);
	// What is open stays open when it gets another name or place.
	const last = useRef<{ path?: string; id?: string }>({});
	const query = useQuery({
		queryKey: ["documents", scope, input],
		queryFn: () => {
			const { path, id } = last.current;
			return browseLibrary({
				data: { ...input, open: path === input.path ? id : undefined },
			});
		},
		placeholderData: keepPreviousData,
		gcTime: 0,
		retry: false,
	});
	const data = query.data;
	const refresh = () => client.invalidateQueries({ queryKey: ["documents"] });
	const uploads = useUploads(refresh);
	if (data?.at && !query.isPlaceholderData)
		last.current = {
			path: data.path,
			id: data.open?.id ?? data.at.folderId ?? undefined,
		};
	// An address as the board has it, or one that the change of a name left
	// behind.
	const shown = !query.isPlaceholderData && data?.at ? data.path : undefined;
	useEffect(() => {
		if (shown !== undefined && shown !== (path ?? ""))
			void navigate({ ...at(shown, search), replace: true });
	}, [shown, path, search, navigate]);

	async function settle(
		change: Promise<{ ok: true } | { ok: false; message: string }>,
		done?: string,
	) {
		try {
			const result = await change;
			if (!result.ok) {
				refuse(result.message);
				return false;
			}
			await refresh();
			if (done) toast.success(done);
			return true;
		} catch {
			refuse("The change was not saved. Refresh and try again.");
			return false;
		}
	}
	const change = (input: TreeInput, done?: string) =>
		settle(changeLibrary({ data: input }), done);
	const share = (input: ShareInput, done: string) =>
		settle(shareDocument({ data: input }), done);
	const name = (id: string | null) =>
		data?.tree.find((place) => place.id === id)?.name ?? "All documents";
	/** The folder with those above it. */
	const trail = (id: string | null): string => {
		const place = data?.tree.find((one) => one.id === id);
		if (!place) return "";
		const above = trail(place.parentId);
		return above ? `${above} / ${place.name}` : place.name;
	};
	async function move(load: Load, to: string | null) {
		const folders = load.folders.filter((row) => row.parentId !== to);
		const documents = load.documents.filter((row) => row.folderId !== to);
		if (!folders.length && !documents.length) return true;
		const step = (ids: { folders: Place[]; documents: LibraryItem[] }) => ({
			action: "move" as const,
			folderIds: ids.folders.map((row) => row.id),
			documentIds: ids.documents.map((row) => row.documentId),
		});
		if (!(await change({ ...step({ folders, documents }), to }))) return false;
		const target = data?.tree.find((place) => place.id === to)?.audience;
		const apart = [...folders, ...documents].filter(
			(row) => target && row.audience !== target,
		);
		// Back to where each of them was.
		const before = new Map<string | null, Load>();
		const from = (id: string | null) => {
			const there = before.get(id) ?? { folders: [], documents: [] };
			before.set(id, there);
			return there;
		};
		for (const row of folders) from(row.parentId).folders.push(row);
		for (const row of documents) from(row.folderId).documents.push(row);
		toast.success(`Moved ${loadOf({ folders, documents })} to ${name(to)}.`, {
			description:
				target && apart.length
					? `The folder is ${audienceWords[target].name}. ${apart.length === 1 ? "What you moved" : `${apart.length} of them`} did not change: the same people as before can open ${apart.length === 1 ? "it" : "them"}.`
					: undefined,
			duration: 10000,
			action: data?.board
				? {
						label: "Undo",
						onClick: async () => {
							for (const [id, rows] of before)
								if (!(await change({ ...step(rows), to: id }))) return;
						},
					}
				: undefined,
		});
		return true;
	}
	return {
		scope,
		query,
		data,
		search,
		window,
		open,
		close: () => open(undefined),
		dragging,
		drag,
		refresh,
		uploads,
		change,
		share,
		move,
		name,
		trail,
	};
}
export type Desk = Omit<ReturnType<typeof useLibrary>, "data"> & {
	data: LibraryPage;
};
export const DeskContext = createContext<Desk | null>(null);
export function useDesk() {
	const desk = use(DeskContext);
	if (!desk) throw new Error("No library around this part");
	return desk;
}

/** Whether these can go into that folder. A folder cannot go into itself. */
export function fits(tree: Place[], load: Load, to: string | null) {
	for (
		let at = to;
		at;
		at = tree.find((place) => place.id === at)?.parentId ?? null
	)
		if (load.folders.some((folder) => folder.id === at)) return false;
	return [
		...load.folders.map((row) => row.parentId),
		...load.documents.map((row) => row.folderId),
	].some((from) => from !== to);
}
/** Makes an element a place to drop files, documents and folders on. */
export function useDrop(folderId: string | null, active = true) {
	const { data, dragging, drag, move, uploads } = useDesk();
	const [over, setOver] = useState(false);
	// Entering a child comes before leaving the parent.
	const depth = useRef(0);
	const takes = (event: DragEvent) =>
		active &&
		(dragging
			? fits(data.tree, dragging, folderId)
			: data.rights.add && event.dataTransfer.types.includes("Files"));
	const leave = () => {
		depth.current = 0;
		setOver(false);
	};
	return {
		over,
		props: {
			onDragEnter(event: DragEvent) {
				if (!takes(event)) return;
				event.preventDefault();
				event.stopPropagation();
				depth.current++;
				setOver(true);
			},
			onDragOver(event: DragEvent) {
				if (!takes(event)) return;
				event.preventDefault();
				event.stopPropagation();
				event.dataTransfer.dropEffect = dragging ? "move" : "copy";
			},
			onDragLeave(event: DragEvent) {
				if (!takes(event)) return;
				event.stopPropagation();
				if (--depth.current <= 0) leave();
			},
			onDrop(event: DragEvent) {
				if (!takes(event)) return;
				event.preventDefault();
				event.stopPropagation();
				leave();
				if (dragging) {
					void move(dragging, folderId);
					drag(undefined);
				} else uploads.drop(event.dataTransfer, folderId);
			},
		},
	};
}
