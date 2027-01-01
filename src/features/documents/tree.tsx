import {
	IconChevronRight,
	IconFolder,
	IconFolderOpen,
	IconFolders,
} from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { at } from "./address";
import { type Audience, audiences, audienceWords, widens } from "./audience";
import { AudienceMark, audienceIcons, audienceInk } from "./audience-mark";
import { type Place, useDesk, useDrop } from "./desk";
import { count } from "./styles";

type Node = Place | null;
const idOf = (node: Node) => node?.id ?? "";

/**
 * The folders. Arrows walk through them and open or close them, Enter shows
 * one, F2 gives it another name and Alt with an arrow moves it up or down.
 */
export function FolderTree({ current }: { current: string | null }) {
	const { data, change, open, dragging } = useDesk();
	const { tree, rights } = data;
	const above = (id: string | null): string[] => {
		const place = tree.find((one) => one.id === id);
		return place ? [...above(place.parentId), place.id] : [];
	};
	const [expanded, setExpanded] = useState(() => new Set(above(current)));
	// The way to what the page shows is open. After that it is up to the person.
	const way = above(current).slice(0, -1).join(" ");
	useEffect(() => {
		if (way) setExpanded((all) => new Set([...all, ...way.split(" ")]));
	}, [way]);
	const toggle = (id: string, to?: boolean) =>
		setExpanded((all) => {
			const next = new Set(all);
			if (to ?? !next.has(id)) next.add(id);
			else next.delete(id);
			return next;
		});
	const inside = (id: string | null) =>
		tree.filter((place) => place.parentId === id);
	const walk = (id: string | null): Place[] =>
		inside(id).flatMap((place) =>
			expanded.has(place.id) ? [place, ...walk(place.id)] : [place],
		);
	const nodes: Node[] = [null, ...walk(null)];
	// One entry takes part in the order of the Tab key: the last one used.
	const [focus, setFocus] = useState<string>();
	const active = nodes.some((node) => idOf(node) === focus)
		? focus
		: nodes.some((node) => idOf(node) === (current ?? ""))
			? (current ?? "")
			: "";
	const box = useRef<HTMLDivElement>(null);
	const go = (node?: Node) => {
		if (node === undefined) return;
		const id = idOf(node);
		setFocus(id);
		box.current
			?.querySelector<HTMLElement>(`[data-folder="${id}"]`)
			?.focus({ preventScroll: false });
	};
	function press(event: KeyboardEvent, node: Node) {
		if (event.ctrlKey || event.metaKey) return;
		const index = nodes.indexOf(node);
		const children = node ? inside(node.id) : [];
		const order = (down: boolean) => {
			if (node && rights.folders)
				void change({ action: "order", id: node.id, down });
		};
		const keys: Record<string, () => void> = event.altKey
			? { ArrowUp: () => order(false), ArrowDown: () => order(true) }
			: {
					ArrowDown: () => go(nodes[index + 1]),
					ArrowUp: () => go(nodes[index - 1]),
					Home: () => go(nodes[0]),
					End: () => go(nodes.at(-1)),
					ArrowRight: () => {
						if (!node) go(nodes[1]);
						else if (!children.length) return;
						else if (expanded.has(node.id)) go(children[0]);
						else toggle(node.id, true);
					},
					ArrowLeft: () => {
						if (node && children.length && expanded.has(node.id))
							toggle(node.id, false);
						else if (node)
							go(tree.find((one) => one.id === node.parentId) ?? null);
					},
					F2: () => {
						if (node && rights.folders)
							open({
								kind: "rename",
								id: node.id,
								name: node.name,
								folder: true,
							});
					},
				};
		const act =
			keys[event.key] ??
			// A letter goes to the next folder that begins with it.
			(!event.altKey && /^[\p{L}\p{N}]$/u.test(event.key)
				? () =>
						go(
							[...nodes.slice(index + 1), ...nodes.slice(0, index)].find(
								(one) =>
									one?.name.toLowerCase().startsWith(event.key.toLowerCase()),
							),
						)
				: undefined);
		if (!act) return;
		event.preventDefault();
		act();
	}
	return (
		<div ref={box} role="tree" aria-label="Folders">
			{nodes.map((node) => {
				const id = idOf(node);
				return (
					<Entry
						key={id}
						node={node}
						level={above(node?.id ?? null).length}
						current={(current ?? "") === id}
						tabbable={active === id}
						expanded={
							node && inside(node.id).length ? expanded.has(node.id) : undefined
						}
						parent={tree.find((one) => one.id === node?.parentId)?.audience}
						toggle={(to) => toggle(id, to)}
						onFocus={() => setFocus(id)}
						onKeyDown={(event) => press(event, node)}
						faded={!!dragging?.folders.some((one) => one.id === id)}
					/>
				);
			})}
		</div>
	);
}

function Entry({
	node,
	level,
	current,
	tabbable,
	expanded,
	parent,
	toggle,
	faded,
	...keys
}: {
	node: Node;
	level: number;
	current: boolean;
	tabbable: boolean;
	expanded?: boolean;
	parent?: Audience;
	toggle: (to?: boolean) => void;
	faded: boolean;
	onFocus: () => void;
	onKeyDown: (event: KeyboardEvent) => void;
}) {
	const { data, drag } = useDesk();
	const { over, props } = useDrop(node?.id ?? null);
	// Resting on a closed folder opens it, to drop further inside.
	useEffect(() => {
		if (!over || expanded !== false) return;
		const timer = setTimeout(() => toggle(true), 700);
		return () => clearTimeout(timer);
	});
	const Mark = !node ? IconFolders : expanded ? IconFolderOpen : IconFolder;
	const draggable = !!node && data.rights.folders;
	return (
		<Link
			{...at(node?.path ?? "")}
			activeOptions={{ exact: true }}
			role="treeitem"
			aria-level={level + 1}
			aria-expanded={expanded}
			aria-selected={current}
			aria-current={current ? "page" : undefined}
			tabIndex={tabbable ? 0 : -1}
			data-folder={node?.id ?? ""}
			title={node?.name}
			className={`section-link gap-1.5 pr-1.5 ${over ? "bg-primary/15 outline-2 outline-primary -outline-offset-2" : ""} ${faded ? "opacity-50" : ""}`}
			style={{ paddingLeft: `${level * 0.875 - (level ? 0.75 : -0.25)}rem` }}
			draggable={draggable}
			onDragStart={(event) => {
				if (!node || !draggable) return;
				event.dataTransfer.effectAllowed = "move";
				event.dataTransfer.setData("text/plain", node.name);
				drag({ folders: [node], documents: [] });
			}}
			onDragEnd={() => drag(undefined)}
			{...props}
			{...keys}
		>
			{node && (
				// The arrow keys do the same. This one is for the pointer.
				<span
					aria-hidden
					className={`grid size-5 shrink-0 place-items-center rounded ${expanded === undefined ? "invisible" : "hover:bg-muted"}`}
					onClick={(event) => {
						event.preventDefault();
						event.stopPropagation();
						toggle();
					}}
				>
					<IconChevronRight size={14} className={expanded ? "rotate-90" : ""} />
				</span>
			)}
			<Mark size={16} className="shrink-0" aria-hidden />
			<span className="min-w-0 flex-1 leading-5 break-words">
				{node?.name ?? "All documents"}
			</span>
			{node && <Inside place={node} />}
			{node && <AudienceMark audience={node.audience} parent={parent} />}
		</Link>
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
