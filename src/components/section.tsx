// The parts that a section of the signed-in application is built from. See
// "Screens of the signed-in application" in docs/ARCHITECTURE.md.
import { type Icon, IconChevronDown } from "@tabler/icons-react";
import {
	createLink,
	useHydrated,
	useLocation,
	useNavigate,
} from "@tanstack/react-router";
import {
	type ComponentProps,
	createContext,
	type ReactNode,
	use,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";

/** A part of a screen that has an address of its own. */
export type Part = {
	// Its name in the address, which is also how the page knows it.
	search: Record<string, string>;
	label: string;
	// The heading it stands under in the sidebar.
	group?: string;
};
/** What the address of a part names. */
export const partId = (part: Part) => Object.values(part.search)[0];
/** A screen in the menu, with how much waits there. */
export type Place = {
	to: string;
	label: string;
	current: boolean;
	count: number;
	parts?: Part[];
};
// The shell names the screens of the section that the page belongs to.
export const PlacesContext = createContext<{
	title: string;
	places: Place[];
	notice?: ReactNode;
}>({ title: "", places: [] });

export function Count({ n, label = "waiting" }: { n: number; label?: string }) {
	if (!n) return null;
	return (
		<span
			className="ml-auto shrink-0 pl-2 text-xs tabular-nums"
			title={`${n} ${label}`}
		>
			{n}
			<span className="sr-only"> {label}</span>
		</span>
	);
}

type ItemProps = {
	icon?: Icon;
	count?: number;
	countLabel?: string;
	// Whether this is what the main area shows.
	current?: boolean;
};
const inside = ({
	icon: Mark,
	count = 0,
	countLabel,
	children,
}: ItemProps & { children?: ReactNode }) => (
	<>
		{Mark && <Mark size={16} className="shrink-0" aria-hidden />}
		<span className="min-w-0 break-words">{children}</span>
		<Count n={count} label={countLabel} />
	</>
);
function Anchor({
	icon,
	count,
	countLabel,
	current,
	children,
	"aria-current": page,
	className = "",
	...props
}: ItemProps & ComponentProps<"a">) {
	return (
		<a
			{...props}
			className={`section-link ${className}`}
			aria-current={(current ?? !!page) ? "page" : undefined}
		>
			{inside({ icon, count, countLabel, children })}
		</a>
	);
}
/** An entry of the section sidebar that opens an address. */
export const SectionLink = createLink(Anchor);
/** An entry that changes what the page shows without an address of its own. */
export function SectionButton({
	icon,
	count,
	countLabel,
	current,
	children,
	...props
}: ItemProps & ComponentProps<"button">) {
	return (
		<button
			type="button"
			{...props}
			className="section-link"
			aria-current={current ? "true" : undefined}
		>
			{inside({ icon, count, countLabel, children })}
		</button>
	);
}
/** Entries that belong together, under a heading when they need one. */
export function SectionGroup({
	title,
	action,
	children,
}: {
	title?: string;
	// A small control beside the heading.
	action?: ReactNode;
	children: ReactNode;
}) {
	const id = useId();
	return (
		// biome-ignore lint/a11y/useSemanticElements: no form controls
		<div
			role="group"
			aria-labelledby={title ? id : undefined}
			className="mt-4 first:mt-0"
		>
			{title && (
				<div className="flex items-center justify-between px-2.5 pb-1">
					<h2
						id={id}
						className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
					>
						{title}
					</h2>
					{action}
				</div>
			)}
			{children}
		</div>
	);
}

type Offer = {
	// The part that is open, as its address names it.
	at?: string;
	counts?: Partial<Record<string, number>>;
	// What the counts mean, for people who cannot see them beside the name.
	countLabel?: string;
	// Parts this person cannot open, where only the data tells.
	without?: string[];
};
/** The parts of the open screen that the menu lists, each an address. */
function Parts({
	place,
	at,
	counts = {},
	countLabel,
	without = [],
}: Offer & { place: Place }) {
	const parts = (place.parts ?? []).filter(
		(part) => !without.includes(partId(part)),
	);
	const groups = [...new Set(parts.map(({ group }) => group))];
	return groups.map((group) => (
		<SectionGroup key={group ?? ""} title={group}>
			{parts
				.filter((part) => part.group === group)
				.map((part) => (
					<SectionLink
						key={partId(part)}
						to={place.to}
						search={part.search as never}
						current={partId(part) === at}
						count={counts[partId(part)]}
						countLabel={countLabel}
					>
						{part.label}
					</SectionLink>
				))}
		</SectionGroup>
	));
}
// The open section: its name for the heading, and room at the end of its
// sidebar.
const HereContext = createContext<{ here?: string; slot?: HTMLElement | null }>(
	{},
);
/**
 * Adds entries to the sidebar from inside the page, where the records they
 * count are at hand.
 */
export function SectionMore({ children }: { children: ReactNode }) {
	const { slot } = use(HereContext);
	return slot && createPortal(children, slot);
}
/** How much waits on the open screen, as the menu counts it. */
export const useWaiting = () =>
	use(PlacesContext).places.find(({ current }) => current)?.count ?? 0;
/**
 * The record that is open, from the history entry, or `named` from the
 * address. The server knows no history entry, so after a reload the page is
 * drawn without it first.
 */
export function useOpenRecord(named?: string) {
	const record = useLocation({ select: (at) => at.state.record });
	return (useHydrated() ? record : undefined) ?? named;
}
/**
 * Opens the part that holds what an older link names after the #. The server
 * never sees that piece of an address, so the page moves on by itself.
 */
export function useOldAnchors(
	to: string,
	at: string,
	anchors: Record<string, string>,
) {
	const hash = useLocation({ select: (now) => now.hash });
	const navigate = useNavigate();
	const moved = useRef("");
	const view = Object.hasOwn(anchors, hash) ? anchors[hash] : at;
	useEffect(() => {
		// Only once, so that the sidebar still leads elsewhere.
		if (view !== at && moved.current !== hash)
			void navigate({
				to,
				search: { view } as never,
				hash,
				replace: true,
			});
		moved.current = hash;
	}, [navigate, to, view, at, hash]);
}

/**
 * One section: its sidebar and the main area. The other screens of the group
 * and the parts of this one are there already, `at` the open one. `nav` is
 * what the page adds, such as folders or saved filters. On a small screen the sidebar is a bar above the
 * content that names where you are and opens the choices.
 */
export function Section({
	nav,
	here: named,
	flush,
	wide,
	children,
	...offer
}: Offer & {
	nav?: ReactNode;
	// What the page shows now, for the bar on a small screen.
	here?: string;
	// The page brings its own columns and runs to the edges.
	flush?: boolean;
	// More room for the sidebar, for names at several levels.
	wide?: boolean;
	children: ReactNode;
}) {
	const { title, places, notice } = use(PlacesContext);
	const href = useLocation({ select: (at) => at.href });
	// Going somewhere closes it.
	const [openAt, setOpenAt] = useState<string>();
	const [slot, setSlot] = useState<HTMLElement | null>(null);
	const open = openAt === href;
	const id = useId();
	const current = places.find((place) => place.current);
	const parts = current?.parts?.length ? current : undefined;
	// An address can name a part that the menu does not offer this person.
	const shut =
		!!offer.at &&
		!!parts &&
		(offer.without?.includes(offer.at) ||
			!parts.parts?.some((part) => partId(part) === offer.at));
	const here =
		named ??
		parts?.parts?.find((part) => !!offer.at && partId(part) === offer.at)
			?.label;
	const within = useMemo(() => ({ here, slot }), [here, slot]);
	const own = !!nav || !!parts;
	const beside = places.length > 1 || own;
	const list = (
		<>
			{places.length > 1 &&
				places.map((place) => (
					<SectionLink
						key={place.to}
						to={place.to}
						current={place.current}
						count={place.count}
					>
						{place.label}
					</SectionLink>
				))}
			{own && (
				<div className={places.length > 1 ? "mt-3 border-t pt-3" : ""}>
					{parts && <Parts place={parts} {...offer} />}
					{nav}
					<div ref={setSlot} className="mt-4 empty:hidden" />
				</div>
			)}
		</>
	);
	return (
		<div className="flex min-w-0 flex-1 flex-col lg:flex-row">
			{beside && (
				<aside
					className={`border-b bg-sidebar/50 print:hidden lg:sticky lg:top-(--bar) lg:h-[calc(100dvh-var(--bar))] lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-b-0 ${wide ? "lg:w-64" : "lg:w-52"}`}
				>
					<button
						type="button"
						aria-expanded={open}
						aria-controls={id}
						className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-sm font-medium lg:hidden"
						onClick={() => setOpenAt(open ? undefined : href)}
					>
						<span className="min-w-0 truncate">
							{[...new Set([current?.label ?? title, here])]
								.filter(Boolean)
								.join(" · ")}
						</span>
						<IconChevronDown
							size={16}
							aria-hidden
							className={`ml-auto shrink-0 ${open ? "rotate-180" : ""}`}
						/>
					</button>
					{/* biome-ignore lint/a11y/noStaticElementInteractions: a choice closes it */}
					{/* biome-ignore lint/a11y/useKeyWithClickEvents: keys click the choice */}
					<div
						id={id}
						className={`p-3 pt-0 lg:block lg:pt-4 ${open ? "" : "max-lg:hidden"}`}
						onClick={(event) => {
							if ((event.target as Element).closest(".section-link"))
								setOpenAt(undefined);
						}}
					>
						<nav aria-label={title}>{list}</nav>
					</div>
				</aside>
			)}
			<main
				id="main"
				tabIndex={-1}
				className={`min-w-0 flex-1 focus:outline-none ${flush ? "" : "px-4 py-5 md:px-7"}`}
			>
				{notice && (
					<div className={flush ? "px-4 pt-4 empty:hidden" : "contents"}>
						{notice}
					</div>
				)}
				{shut ? (
					<p role="alert">Your rights do not open this part.</p>
				) : (
					<HereContext value={within}>{children}</HereContext>
				)}
			</main>
		</div>
	);
}

/**
 * The heading of a page with the actions that belong to all of it. Without a
 * title it names the open part of the section.
 */
export function PageHeader({
	title,
	detail,
	children,
}: {
	title?: string;
	detail?: ReactNode;
	children?: ReactNode;
}) {
	const { here } = use(HereContext);
	return (
		<header className="flex flex-wrap items-center gap-x-4 gap-y-2">
			<div className="mr-auto min-w-0">
				<h1 className="text-2xl font-semibold">{title ?? here}</h1>
				{detail && (
					<div className="text-sm text-muted-foreground">{detail}</div>
				)}
			</div>
			{children}
		</header>
	);
}
/** Controls for what is below, in one line that stays while it scrolls. */
export function Toolbar({
	label,
	className = "",
	children,
}: {
	label: string;
	className?: string;
	children: ReactNode;
}) {
	return (
		// biome-ignore lint/a11y/useSemanticElements: no fieldset, so that it can be a flex row
		<div
			role="group"
			aria-label={label}
			className={`flex min-w-0 flex-wrap items-center gap-2 border-b bg-background text-sm ${className}`}
		>
			{children}
		</div>
	);
}
