// The parts that a section of the signed-in application is built from. See
// "Screens of the signed-in application" in docs/ARCHITECTURE.md.
import { type Icon, IconChevronDown } from "@tabler/icons-react";
import { createLink, useHydrated, useLocation } from "@tanstack/react-router";
import {
	type ComponentProps,
	createContext,
	type ReactNode,
	use,
	useEffect,
	useId,
	useState,
} from "react";
import { useRecordProblem } from "#/features/references/record";
import { Hint } from "./hint";

/** A page of a screen, with an address of its own. */
export type Part = {
	// Its name in the address, which is also how the screen knows it.
	search: Record<string, string>;
	label: string;
	// The heading it stands under in the menu.
	group?: string;
	// Whether only the data tells who can open it. The screen says so.
	asks?: boolean;
};
/** What the address of a page names. */
export const partId = (part: Part) => Object.values(part.search)[0];
/** The open screen, with how much waits there. */
export type Place = {
	to: string;
	label: string;
	count: number;
	parts?: Part[];
};
/** What a screen tells the menu about its pages. */
export type Told = {
	// The page that is open, as its address names it.
	at?: string;
	counts?: Partial<Record<string, number>>;
	// What the counts mean, for people who cannot see them beside the name.
	countLabel?: string;
	// Pages this person cannot open, once the data is there to tell.
	without?: string[];
};
// The shell names the open screen and listens to what it says.
export const PlaceContext = createContext<{
	place?: Place;
	notice?: ReactNode;
	tell?: (said: string) => void;
}>({});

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

// The name of the open page, for the heading.
const HereContext = createContext<string | undefined>(undefined);
/** How much waits on the open screen, as the menu counts it. */
export const useWaiting = () => use(PlaceContext).place?.count ?? 0;
/**
 * What the page starts from, out of the history entry. The server knows no
 * history entry, so after a reload the page is drawn without it first.
 */
export function useOrigin() {
	const from = useLocation({ select: (at) => at.state.from });
	return useHydrated() ? from : undefined;
}
/**
 * One screen: the main area, and what the menu shall know about its pages.
 * `nav` gives it a sidebar of its own. Only a screen with many items of its
 * own has one, such as mailboxes or a tree of folders. On a small screen that
 * sidebar is a bar above the content that names where you are and opens the
 * choices.
 */
export function Section({
	nav,
	here: named,
	flush,
	wide,
	children,
	at,
	counts,
	countLabel,
	without,
}: Told & {
	nav?: ReactNode;
	// What the page shows now, for the bar on a small screen.
	here?: string;
	// The page brings its own columns and runs to the edges.
	flush?: boolean;
	// More room for the sidebar, for names at several levels.
	wide?: boolean;
	children: ReactNode;
}) {
	const { place, notice, tell } = use(PlaceContext);
	const href = useLocation({ select: (now) => now.href });
	// Going somewhere closes it.
	const [openAt, setOpenAt] = useState<string>();
	const open = openAt === href;
	const id = useId();
	// As text, so that the same content is the same.
	const said = JSON.stringify({
		to: place?.to,
		at,
		counts,
		countLabel,
		without,
	});
	useEffect(() => tell?.(said), [tell, said]);
	const parts = place?.parts ?? [];
	const part = parts.find((one) => partId(one) === at);
	// An address can name a page that the menu does not offer this person.
	const shut =
		!!at && parts.length > 0 && (!part || !!without?.includes(partId(part)));
	const here = named ?? part?.label;
	const problem = useRecordProblem();
	return (
		<div className="flex min-w-0 flex-1 flex-col lg:flex-row">
			{nav && (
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
							{[...new Set([place?.label, here])].filter(Boolean).join(" · ")}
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
						<nav aria-label={place?.label}>{nav}</nav>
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
				{problem ? (
					<p role="alert" className={flush ? "p-4" : undefined}>
						{problem}
					</p>
				) : shut ? (
					<p role="alert">Your rights do not open this page.</p>
				) : (
					<HereContext value={here}>{children}</HereContext>
				)}
			</main>
		</div>
	);
}

/**
 * The heading of a page with the actions that belong to all of it. Without a
 * title it names the open page of the screen.
 */
export function PageHeader({
	title,
	detail,
	hint,
	children,
}: {
	title?: string;
	detail?: ReactNode;
	// What somebody can ask for about the page.
	hint?: string;
	children?: ReactNode;
}) {
	const here = use(HereContext);
	return (
		<header className="flex flex-wrap items-center gap-x-4 gap-y-2">
			<div className="mr-auto min-w-0">
				<div className="flex items-center">
					<h1 className="text-2xl font-semibold">{title ?? here}</h1>
					{hint && <Hint>{hint}</Hint>}
				</div>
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

/** Finds something in what a page lists. */
export function Search({
	label,
	value,
	onChange,
	className = "flex-1 basis-48 sm:max-w-72",
}: {
	label: string;
	value: string;
	onChange: (words: string) => void;
	className?: string;
}) {
	return (
		<input
			type="search"
			aria-label={label}
			placeholder={label}
			title={label}
			className={`field min-h-9 min-w-0 ${className}`}
			value={value}
			onChange={(event) => onChange(event.target.value)}
		/>
	);
}
/** Narrows what a page lists, with how many there are of each. */
export function Filter<T extends string>({
	label,
	choices,
	value,
	onChange,
	className = "",
}: {
	label: string;
	choices: { id: T; label: string; count?: number }[];
	value: NoInfer<T>;
	onChange: (id: T) => void;
	className?: string;
}) {
	return (
		<label className="flex max-w-full items-center gap-2 text-sm">
			<span className="shrink-0">{label}</span>
			<select
				className={`field min-h-9 min-w-0 ${className}`}
				value={value}
				onChange={(event) => onChange(event.target.value as T)}
			>
				{choices.map(({ id, label: name, count }) => (
					<option key={id} value={id}>
						{name}
						{count === undefined ? "" : ` · ${count}`}
					</option>
				))}
			</select>
		</label>
	);
}
/** One of a few ways to look at the same records, joined to the next. */
export const segment =
	"grid min-h-9 place-items-center border px-3 text-sm aria-[current]:bg-accent aria-[current]:font-semibold";
/** A few views of one record or list, side by side. Takes `TabLink`s. */
export function Tabs({
	label,
	children,
}: {
	label: string;
	children: ReactNode;
}) {
	return (
		<nav
			aria-label={label}
			className="flex flex-wrap gap-x-5 border-b text-sm print:hidden"
		>
			{children}
		</nav>
	);
}
/** A view with an address of its own. */
export const TabLink = createLink(
	({
		icon: _,
		count,
		countLabel,
		current,
		children,
		"aria-current": page,
		...props
	}: ItemProps & ComponentProps<"a">) => (
		<a
			{...props}
			aria-current={(current ?? !!page) ? "page" : undefined}
			className="-mb-px flex min-h-9 items-center border-b-2 border-transparent hover:border-current aria-[current]:border-primary aria-[current]:font-semibold"
		>
			{children}
			<Count n={count ?? 0} label={countLabel} />
		</a>
	),
);
