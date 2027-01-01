import { type Icon, IconChevronRight } from "@tabler/icons-react";
import { createLink } from "@tanstack/react-router";
import {
	type ComponentProps,
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useMemo,
	useRef,
	useSyncExternalStore,
} from "react";
import { Count, type Part, partId, type Told } from "#/components/section";
import { account, type Destination, type Group, waitsAt } from "../navigation";
import { remembered } from "./remembered";

// What the person opened or closed by hand, by the ID of the line.
const openings = remembered("menu-open");
function read(text: string): Record<string, boolean> {
	try {
		return JSON.parse(text || "{}");
	} catch {
		return {};
	}
}
const keep = (change: Record<string, boolean | undefined>) =>
	openings.write(JSON.stringify({ ...read(openings.read()), ...change }));

// What was closed on the way to a page opens again.
function open(ids: string[]) {
	const now = read(openings.read());
	keep(
		Object.fromEntries(
			ids.filter((id) => now[id] === false).map((id) => [id, undefined]),
		),
	);
}

export type Said = Told & { to?: string };
// One line of the menu. With an address it is a link, and without one it only
// opens what it holds.
type Line = {
	id: string;
	label: string;
	icon?: Icon;
	to?: string;
	search?: Record<string, string>;
	count: number;
	countLabel?: string;
	// The heading it stands under.
	heading?: string;
	// Whether the open page is this one or one below it.
	here: boolean;
	lines: Line[];
};
const names = (part: Part, search: Record<string, unknown>) =>
	Object.entries(part.search).every(([key, value]) => search[key] === value);

type Shown = {
	groups: Group[];
	// The open screen, the search of its address and what it says of its pages.
	item?: Destination;
	search: Record<string, unknown>;
	said: Said;
	counts: Record<string, number>;
};
function linesOf({ groups, item, search, said, counts }: Shown): Line[] {
	const screen = ({ to, label, parts = [] }: Destination): Line => {
		const here = to === item?.to;
		const told: Told = here && said.to === to ? said : {};
		const pages = parts.filter((part) =>
			told.without ? !told.without.includes(partId(part)) : !part.asks,
		);
		// What waits on a page that this person does not have is not for them.
		const about = waitsAt[to];
		const count =
			about && pages.length && !pages.some((part) => partId(part) === about)
				? 0
				: (counts[to] ?? 0);
		const addressed = pages.find((part) => names(part, search));
		const open = here && (told.at ?? (addressed && partId(addressed)));
		return {
			id: to,
			label,
			to,
			count,
			here,
			// A single page needs no line of its own.
			lines: (pages.length > 1 ? pages : []).map((part): Line => {
				const id = partId(part);
				const own = told.counts?.[id];
				return {
					id: `${to} ${id}`,
					label: part.label,
					to,
					search: part.search,
					count: own ?? (about === id ? count : 0),
					countLabel: own === undefined ? undefined : told.countLabel,
					heading: part.group,
					here: open === id,
					lines: [],
				};
			}),
		};
	};
	return [...groups, account].map(({ title, icon, items }): Line => {
		const lines = items.map(screen);
		// A group of one screen is that screen.
		if (lines.length === 1) return { ...lines[0], icon };
		return {
			id: title,
			label: title,
			icon,
			count: lines.reduce((sum, { count }) => sum + count, 0),
			here: lines.some(({ here }) => here),
			lines,
		};
	});
}

const rowOf = (line?: Element | null) =>
	line?.querySelector<HTMLElement>("[data-line]");
// Up and down go over the lines that show. Right opens what a line holds, and
// left closes it or goes back to the line it belongs to.
function walk(event: KeyboardEvent<HTMLElement>) {
	const line = (event.target as Element).closest("li");
	const row = rowOf(line);
	if (!line || !row || event.ctrlKey || event.metaKey || event.altKey) return;
	const rows = [
		...event.currentTarget.querySelectorAll<HTMLElement>("[data-line]"),
	].filter((one) => one.checkVisibility());
	const at = rows.indexOf(row);
	const toggle = line.querySelector<HTMLElement>(
		":scope > div > [data-toggle]",
	);
	const open = toggle?.getAttribute("aria-expanded") === "true";
	switch (event.key) {
		case "ArrowDown":
			rows[at + 1]?.focus();
			break;
		case "ArrowUp":
			rows[at - 1]?.focus();
			break;
		case "Home":
			rows[0].focus();
			break;
		case "End":
			rows.at(-1)?.focus();
			break;
		case "ArrowRight":
			if (open) rowOf(line.querySelector("ul"))?.focus();
			else toggle?.click();
			break;
		case "ArrowLeft":
			if (toggle && open) toggle.click();
			else {
				const list = line.parentElement;
				const box = list?.parentElement;
				if (box?.popover) box.hidePopover();
				rowOf(list?.closest("li"))?.focus();
			}
			break;
		default:
			return;
	}
	event.preventDefault();
}

/**
 * The sections, with their screens and the pages of these under them. The way
 * to the open page shows, and otherwise what the person opened. Who closes the
 * open section finds it closed until they go to another page in it.
 */
export function Menu({ icons, ...shown }: Shown & { icons?: boolean }) {
	const text = useSyncExternalStore(
		openings.subscribe,
		openings.read,
		() => "",
	);
	const chosen = useMemo(() => read(text), [text]);
	const lines = linesOf(shown);
	const way = lines
		.flatMap((line) => [line, ...line.lines])
		.filter((line) => line.here)
		.map(({ id }) => id)
		.join("\n");
	const before = useRef("");
	useEffect(() => {
		// Not on the first page, so that a reload changes nothing.
		if (before.current && before.current !== way) open(way.split("\n"));
		before.current = way;
	}, [way]);

	const list = (rows: Line[], depth: number): ReactNode => (
		<ul
			className={
				depth < 1
					? "grid gap-0.5"
					: `my-0.5 border-l pl-1.5 ${depth === 1 ? "ml-4.5" : "ml-3"}`
			}
		>
			{rows.map((line, index) => {
				const { id, label, heading, lines: held } = line;
				const open = chosen[id] ?? line.here;
				const toggle = () => keep({ [id]: !open });
				return (
					<li
						key={id}
						className={
							depth === 0 && line === rows.at(-1)
								? "mt-2 border-t pt-2"
								: undefined
						}
					>
						{heading && heading !== rows[index - 1]?.heading && (
							<p className="px-2.5 pt-2 pb-0.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
								{heading}
							</p>
						)}
						<div className="flex items-center gap-0.5">
							<Row line={line} depth={depth} open={open} toggle={toggle} />
							{line.to && held.length > 0 && (
								<button
									type="button"
									data-toggle
									aria-expanded={open}
									aria-label={`Pages of ${label}`}
									className="grid size-7 shrink-0 place-items-center rounded-lg hover:bg-muted"
									onClick={toggle}
								>
									<Chevron open={open} />
								</button>
							)}
						</div>
						{open && held.length > 0 && list(held, depth + 1)}
					</li>
				);
			})}
		</ul>
	);
	return (
		<nav aria-label="Workspace" onKeyDown={walk}>
			{icons ? (
				<ul className="grid gap-0.5">
					{lines.map((line) => (
						<li key={line.id}>
							<IconLine line={line}>{list(line.lines, 1)}</IconLine>
						</li>
					))}
				</ul>
			) : (
				list(lines, 0)
			)}
		</nav>
	);
}
function Chevron({ open }: { open: boolean }) {
	return (
		<IconChevronRight
			size={16}
			aria-hidden
			className={`shrink-0 text-muted-foreground ${open ? "rotate-90" : ""}`}
		/>
	);
}
function Row({
	line,
	depth,
	open,
	toggle,
}: {
	line: Line;
	depth: number;
	open: boolean;
	toggle: () => void;
}) {
	const { label, icon: Mark, to, search, here, lines } = line;
	const inside = (
		<>
			{Mark && <Mark size={18} className="shrink-0" aria-hidden />}
			<span className="min-w-0 break-words">{label}</span>
			<Count n={line.count} label={line.countLabel} />
		</>
	);
	const below = lines.some((one) => one.here);
	const look = `min-w-0 ${depth ? "section-link" : "workspace-link"} ${here && lines.length ? "font-semibold" : ""}`;
	return to ? (
		<MenuLink
			to={to}
			search={search}
			// The mark is on the page, where one of them is open and shows.
			current={here && !(below && open)}
			className={look}
		>
			{inside}
		</MenuLink>
	) : (
		<button
			type="button"
			data-line
			data-toggle
			aria-expanded={open}
			aria-current={here && !open ? "true" : undefined}
			className={`${look} pr-1.5!`}
			onClick={toggle}
		>
			{inside}
			<span className={line.count ? "" : "ml-auto"}>
				<Chevron open={open} />
			</span>
		</button>
	);
}
// The menu knows better than the address which page is open.
const Anchor = ({
	current,
	"aria-current": _,
	...props
}: { current: boolean } & ComponentProps<"a">) => (
	<a {...props} data-line aria-current={current ? "page" : undefined} />
);
const AnchorLink = createLink(Anchor);
function MenuLink({
	search = {},
	...props
}: {
	to: string;
	search?: Record<string, string>;
	current: boolean;
	className: string;
	title?: string;
	children: ReactNode;
}) {
	return <AnchorLink {...props} search={search as never} />;
}
/** A section as an icon. What it holds comes up beside it. */
function IconLine({ line, children }: { line: Line; children: ReactNode }) {
	const { id, label, icon: Mark, to, count, here, lines } = line;
	const box = useRef<HTMLDivElement>(null);
	const look = "workspace-link relative justify-center px-0";
	const title = [label, count || ""].join(" ").trim();
	const inside = (
		<>
			{Mark && <Mark size={18} className="shrink-0" aria-hidden />}
			<span className="sr-only">{label}</span>
			{count > 0 && (
				<span className="absolute top-1 right-1 size-2 rounded-full bg-primary">
					<span className="sr-only">{count} waiting</span>
				</span>
			)}
		</>
	);
	if (!lines.length && to)
		return (
			<MenuLink to={to} current={here} title={title} className={look}>
				{inside}
			</MenuLink>
		);
	const name = `menu ${id}`.replace(/\W+/g, "-");
	return (
		<>
			<div>
				<button
					type="button"
					data-line
					data-toggle
					popoverTarget={name}
					title={title}
					aria-current={here ? "true" : undefined}
					className={look}
				>
					{inside}
				</button>
			</div>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: a choice closes it */}
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: keys click the choice */}
			<div
				ref={box}
				id={name}
				popover="auto"
				className="inset-auto m-0 max-h-[calc(100dvh-1rem)] w-60 overflow-y-auto rounded-lg border bg-sidebar p-2 text-foreground shadow-lg [&>ul]:ml-0 [&>ul]:border-0 [&>ul]:pl-0"
				onClick={(event) => {
					if ((event.target as Element).closest("a"))
						box.current?.hidePopover();
				}}
				onToggle={(event) => {
					const { current } = box;
					const beside = current?.parentElement?.getBoundingClientRect();
					if (event.newState !== "open" || !current || !beside) return;
					const room = window.innerHeight - current.offsetHeight - 8;
					current.style.left = `${beside.right + 10}px`;
					current.style.top = `${Math.max(8, Math.min(beside.top, room))}px`;
					rowOf(current)?.focus();
				}}
			>
				<p className="px-2.5 pb-1 text-sm font-semibold">{label}</p>
				{children}
			</div>
		</>
	);
}
