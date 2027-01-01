import {
	IconBell,
	IconBuildingCommunity,
	IconLayoutSidebarLeftCollapse,
	IconLayoutSidebarLeftExpand,
	IconLogout,
	IconMenu2,
	IconX,
} from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import {
	type ReactNode,
	useEffect,
	useMemo,
	useRef,
	useSyncExternalStore,
} from "react";
import { Count, PlacesContext, Section } from "#/components/section";
import { ThemeSelector } from "#/components/theme-selector";
import { authClient } from "#/lib/auth-client";
import { ContextSelector } from "../access/selector";
import { type Group, placeOf } from "../navigation";
import { LimitMark, LimitQuestion } from "../outbound/limited";
import { menuCounts } from "../overview/overview.functions";
import { Jump } from "./jump";

type Access = Parameters<typeof ContextSelector>[0]["access"];

const key = "menu-narrow";
const listeners = new Set<() => void>();
const subscribe = (changed: () => void) => {
	listeners.add(changed);
	window.addEventListener("storage", changed);
	return () => {
		listeners.delete(changed);
		window.removeEventListener("storage", changed);
	};
};
function narrowed() {
	try {
		return localStorage.getItem(key) === "yes";
	} catch {
		return false;
	}
}
function narrow(on: boolean) {
	try {
		localStorage.setItem(key, on ? "yes" : "no");
	} catch {}
	for (const changed of listeners) changed();
}
async function signOut() {
	await authClient.signOut();
	window.location.replace("/");
}

/** The sections, each with what waits in all of its screens together. */
function Menu({
	groups,
	current,
	counts,
	icons,
}: {
	groups: Group[];
	current?: Group;
	counts: Record<string, number>;
	// Only the icons. The names are in tooltips and for screen readers.
	icons?: boolean;
}) {
	return (
		<nav aria-label="Workspace" className="grid gap-0.5">
			{groups.map((group) => {
				const { title, icon: Mark, items } = group;
				const n = items.reduce((sum, { to }) => sum + (counts[to] ?? 0), 0);
				return (
					<Link
						key={title}
						to={items[0].to}
						activeOptions={{ exact: true, includeSearch: false }}
						aria-current={group === current ? "page" : undefined}
						title={icons ? [title, n || ""].join(" ").trim() : undefined}
						className={`workspace-link relative ${icons ? "justify-center px-0" : ""}`}
					>
						<Mark size={18} className="shrink-0" aria-hidden />
						<span className={icons ? "sr-only" : "min-w-0"}>{title}</span>
						{icons ? (
							n > 0 && (
								<span className="absolute top-1 right-1 size-2 rounded-full bg-primary">
									<span className="sr-only">{n} waiting</span>
								</span>
							)
						) : (
							<Count n={n} />
						)}
					</Link>
				);
			})}
		</nav>
	);
}

// Everybody has these, whatever their rights.
const account = [
	{ to: "/app/notifications", label: "Notifications" },
	{ to: "/app/security", label: "Account" },
];
/**
 * The frame around every signed-in screen: the top bar and the menu. The page
 * fills the rest. `bare` is for a page that brings its own `Section`.
 */
export function Shell({
	name,
	user,
	access,
	groups,
	bare,
	children,
}: {
	name: string;
	user: { id: string; name: string };
	access: Access;
	groups: Group[];
	bare: boolean;
	children: ReactNode;
}) {
	const { path, href } = useLocation({
		select: (at) => ({ path: at.pathname.replace(/\/$/, ""), href: at.href }),
		structuralSharing: true,
	});
	const icons = useSyncExternalStore(subscribe, narrowed, () => false);
	const drawer = useRef<HTMLDialogElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new page closes it
	useEffect(() => drawer.current?.close(), [href]);
	const { data } = useQuery({
		queryKey: ["menu", user.id, access.officeId],
		queryFn: () => menuCounts(),
		refetchInterval: 60000,
		retry: false,
	});
	const counts = data?.places ?? {};
	const notices = data?.notices ?? 0;
	const here = placeOf(groups, path);
	const places = useMemo(
		() => ({
			title: here?.group.title ?? "Account",
			places: (
				here?.group.items ??
				(account.some(({ to }) => to === path) ? account : [])
			).map(({ to, label }) => ({
				to,
				label,
				current: here ? to === here.item.to : to === path,
				count: data?.places[to] ?? 0,
			})),
			notice: <LimitQuestion account={user.id} />,
		}),
		[here, data, path, user.id],
	);
	return (
		<div className="app min-h-dvh text-foreground">
			<a
				href="#main"
				className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-card focus:p-3"
			>
				Skip to content
			</a>
			<header className="theme-strip sticky top-0 z-30 h-(--bar) border-b bg-sidebar print:hidden">
				<div className="flex h-full items-center gap-2 px-3 md:gap-3 md:px-4">
					<button
						type="button"
						className="icon-button md:hidden"
						aria-label="Menu"
						onClick={() => drawer.current?.showModal()}
					>
						<IconMenu2 size={20} aria-hidden />
					</button>
					<Link
						to="/app"
						className="mr-auto flex min-w-0 items-center gap-2 font-semibold text-sidebar-foreground"
					>
						<IconBuildingCommunity
							size={22}
							className="shrink-0 max-md:hidden"
							aria-hidden
						/>
						<span className="truncate">{name}</span>
					</Link>
					<LimitMark account={user.id} />
					<Jump groups={groups} />
					<div className="max-md:hidden">
						<ContextSelector access={access} />
					</div>
					<ThemeSelector quiet />
					<Link
						to="/app/notifications"
						className="icon-button relative"
						title="Notifications"
					>
						<IconBell size={20} aria-hidden />
						<span className="sr-only">
							Notifications{notices > 0 && `, ${notices} unread`}
						</span>
						{notices > 0 && (
							<span
								aria-hidden
								className="absolute top-1 right-1 size-2 rounded-full bg-primary"
							/>
						)}
					</Link>
					<Link
						to="/app/security"
						title="Your account"
						className="max-w-40 truncate text-sm font-medium hover:underline max-lg:hidden"
					>
						{user.name}
					</Link>
					<button
						className="icon-button max-md:hidden"
						type="button"
						aria-label="Sign out"
						title="Sign out"
						onClick={signOut}
					>
						<IconLogout size={18} aria-hidden />
					</button>
				</div>
			</header>
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it */}
			<dialog
				ref={drawer}
				aria-label="Menu"
				className="m-0 h-dvh max-h-none w-72 max-w-[85vw] border-r bg-sidebar p-3 text-foreground backdrop:bg-black/40 md:hidden"
				onClick={(event) => {
					const { target } = event;
					if (target === drawer.current || (target as Element).closest("a"))
						drawer.current?.close();
				}}
			>
				<div className="flex items-center justify-between gap-2 pb-3">
					<ContextSelector access={access} />
					<button
						type="button"
						className="icon-button ml-auto"
						aria-label="Close menu"
						onClick={() => drawer.current?.close()}
					>
						<IconX size={20} aria-hidden />
					</button>
				</div>
				<Menu groups={groups} current={here?.group} counts={counts} />
				<div className="mt-3 grid gap-0.5 border-t pt-3">
					<Link to="/app/security" className="workspace-link">
						{user.name}
					</Link>
					<button type="button" className="workspace-link" onClick={signOut}>
						Sign out
					</button>
				</div>
			</dialog>
			<div className="flex min-w-0">
				<div
					className={`sticky top-(--bar) flex h-[calc(100dvh-var(--bar))] shrink-0 flex-col overflow-y-auto border-r bg-sidebar p-2 max-md:hidden print:hidden ${icons ? "w-14" : "w-52"}`}
				>
					<Menu
						groups={groups}
						current={here?.group}
						counts={counts}
						icons={icons}
					/>
					<button
						type="button"
						className="icon-button mt-auto"
						aria-pressed={icons}
						aria-label="Show icons only"
						title={icons ? "Show names" : "Show icons only"}
						onClick={() => narrow(!icons)}
					>
						{icons ? (
							<IconLayoutSidebarLeftExpand size={18} aria-hidden />
						) : (
							<IconLayoutSidebarLeftCollapse size={18} aria-hidden />
						)}
					</button>
				</div>
				<PlacesContext value={places}>
					{bare ? children : <Section>{children}</Section>}
				</PlacesContext>
			</div>
		</div>
	);
}
