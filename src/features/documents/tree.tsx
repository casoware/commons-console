import {
	type HotkeyConfig,
	hotkeysCoreFeature,
	type ItemInstance,
	syncDataLoaderFeature,
	type TreeInstance,
} from "@headless-tree/core";
import { useTree } from "@headless-tree/react";
import { IconFolder, IconFolderOpen, IconFolders } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Tree, TreeItem, TreeToggle } from "#/components/ui/tree";
import { cn } from "#/lib/utils";
import { at } from "./address";
import { type Audience, audiences, audienceWords, widens } from "./audience";
import { AudienceMark, audienceIcons, audienceInk } from "./audience-mark";
import { type Place, useDesk, useDrop } from "./desk";
import { count } from "./styles";

// The entry above all folders. It has no folder and cannot be closed.
const all = "";

/**
 * The folders. Arrows walk through them and open or close them, Enter shows
 * one, F2 gives it another name and Alt with an arrow moves it up or down. What
 * is dragged follows the same rules here as in the list.
 */
export function FolderTree({ current }: { current: string | null }) {
	const { data, change, open } = useDesk();
	const { tree: places, rights } = data;
	const byId = useMemo(
		() => new Map(places.map((place) => [place.id, place])),
		[places],
	);
	const above = (id?: string | null): string[] => {
		const place = byId.get(id ?? "");
		return place ? [...above(place.parentId), place.id] : [];
	};
	const [opened, setOpened] = useState(() => above(current));
	// The way to what the page shows is open. After that it is up to the person.
	const way = above(current).slice(0, -1).join(" ");
	useEffect(() => {
		if (way) setOpened((ids) => [...new Set([...ids, ...way.split(" ")])]);
	}, [way]);
	// A new list makes the tree read the folders again.
	const expandedItems = useMemo(
		() => [all, ...opened.filter((id) => byId.has(id))],
		[opened, byId],
	);
	// One entry takes part in the order of the Tab key: the last one used.
	const [used, setUsed] = useState<string | null>(null);
	const seen = (id: string | null) =>
		id === all ||
		(id !== null &&
			byId.has(id) &&
			above(id)
				.slice(0, -1)
				.every((one) => opened.includes(one)));
	const focusedItem = seen(used) ? used : seen(current) ? current : all;
	const folder = (one: TreeInstance<string>) =>
		byId.get(one.getFocusedItem().getId());
	const order = (down: boolean): HotkeyConfig<string> => ({
		hotkey: down ? "Alt+ArrowDown" : "Alt+ArrowUp",
		preventDefault: true,
		handler: (_, one) => {
			const place = folder(one);
			if (place && rights.folders)
				void change({ action: "order", id: place.id, down });
		},
	});
	const tree = useTree<string>({
		rootItemId: "root",
		initialState: { expandedItems: [] },
		state: { expandedItems, focusedItem },
		setExpandedItems: setOpened,
		setFocusedItem: setUsed,
		dataLoader: {
			getItem: (id) => id,
			getChildren: (id) =>
				id === "root"
					? [all]
					: places
							.filter((place) => (place.parentId ?? all) === id)
							.map((place) => place.id),
		},
		getItemName: (item) => byId.get(item.getId())?.name ?? "All documents",
		isItemFolder: (item) => item.getChildren().length > 0,
		features: [syncDataLoaderFeature, hotkeysCoreFeature],
		hotkeys: {
			focusFirstItem: { hotkey: "Home", preventDefault: true },
			focusLastItem: { hotkey: "End", preventDefault: true },
			expandOrDown: {
				hotkey: "ArrowRight",
				preventDefault: true,
				isEnabled: (one) => one.getFocusedItem().isFolder(),
			},
			customRename: {
				hotkey: "F2",
				preventDefault: true,
				handler: (_, one) => {
					const place = folder(one);
					if (place && rights.folders)
						open({
							kind: "rename",
							id: place.id,
							name: place.name,
							folder: true,
						});
				},
			},
			customUp: order(false),
			customDown: order(true),
			// A letter goes to the next folder that begins with it.
			customLetter: {
				hotkey: "LetterOrNumber",
				preventDefault: true,
				handler: (event, one) => {
					const items = one.getItems();
					const from = one.getFocusedItem().getItemMeta().index;
					const letter = event.key.toLowerCase();
					const next = [...items.slice(from + 1), ...items.slice(0, from)].find(
						(item) =>
							byId.get(item.getId())?.name.toLowerCase().startsWith(letter),
					);
					next?.setFocused();
					one.updateDomFocus();
				},
			},
		},
	});
	return (
		<Tree tree={tree} label="Folders">
			{tree.getItems().map((item) => (
				<Entry
					key={item.getKey()}
					item={item}
					place={byId.get(item.getId())}
					parent={byId.get(byId.get(item.getId())?.parentId ?? "")?.audience}
					current={(current ?? all) === item.getId()}
				/>
			))}
		</Tree>
	);
}

function Entry({
	item,
	place,
	parent,
	current,
}: {
	item: ItemInstance<string>;
	// None for what stands for all documents.
	place?: Place;
	parent?: Audience;
	current: boolean;
}) {
	const { data, drag, dragging } = useDesk();
	const { over, props } = useDrop(place?.id ?? null);
	const expandable = !!place && item.isFolder();
	const opened = item.isExpanded();
	// Resting on a closed folder opens it, to drop further inside.
	useEffect(() => {
		if (!over || !expandable || opened) return;
		const timer = setTimeout(() => item.expand(), 700);
		return () => clearTimeout(timer);
	});
	const Mark = !place
		? IconFolders
		: expandable && opened
			? IconFolderOpen
			: IconFolder;
	const draggable = !!place && data.rights.folders;
	return (
		<TreeItem
			item={item}
			expandable={expandable}
			// The entry for all documents has no arrow, and its folders stand below
			// its name.
			style={
				place
					? { paddingLeft: `${item.getItemMeta().level * 0.875 - 0.75}rem` }
					: { paddingLeft: "0.25rem" }
			}
			render={
				<Link {...at(place?.path ?? "")} activeOptions={{ exact: true }} />
			}
			aria-selected={current}
			aria-current={current ? "page" : undefined}
			title={place?.name}
			className={cn(
				over && "bg-primary/15 outline-2 outline-primary -outline-offset-2",
				dragging?.folders.some((one) => one.id === place?.id) && "opacity-50",
			)}
			draggable={draggable}
			onDragStart={(event) => {
				if (!place || !draggable) return;
				event.dataTransfer.effectAllowed = "move";
				event.dataTransfer.setData("text/plain", place.name);
				drag({ folders: [place], documents: [] });
			}}
			onDragEnd={() => drag(undefined)}
			{...props}
		>
			{place && <TreeToggle item={item} expandable={expandable} />}
			<Mark size={16} className="shrink-0" aria-hidden />
			<span className="min-w-0 flex-1 leading-5 break-words">
				{item.getItemName()}
			</span>
			{place && <Inside place={place} />}
			{place && <AudienceMark audience={place.audience} parent={parent} />}
		</TreeItem>
	);
}
// What is in a folder or below it and open to more people than the folder is.
function Inside({ place }: { place: Place }) {
	const more = audiences.filter(
		(audience) => widens(place.audience, audience) && place.holds[audience] > 0,
	);
	if (!more.length) return null;
	const words = more
		.map(
			(audience) =>
				`${count(place.holds[audience], "document")} in it ${place.holds[audience] === 1 ? "is" : "are"} ${audienceWords[audience].name}`,
		)
		.join(", ");
	return (
		<span className="flex shrink-0" title={words}>
			{more.map((audience) => {
				const Mark = audienceIcons[audience];
				return (
					<Mark
						key={audience}
						size={12}
						aria-hidden
						className={`${audienceInk[audience]} opacity-80`}
					/>
				);
			})}
			<span className="sr-only">, {words}</span>
		</span>
	);
}
