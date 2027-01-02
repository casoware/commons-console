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
	useState,
	useSyncExternalStore,
} from "react";
import { PlaceContext, Section } from "#/components/section";
import { ThemeSelector } from "#/components/theme-selector";
import { authClient } from "#/lib/auth-client";
import { ContextSelector } from "../access/selector";
import { account, type Group, placeOf } from "../navigation";
import { LimitMark, LimitQuestion } from "../outbound/limited";
import { menuCounts } from "../overview/overview.functions";
import { Jump } from "./jump";
import { Menu, type Said } from "./menu";
import { remembered } from "./remembered";

type Access = Parameters<typeof ContextSelector>[0]["access"];

const narrow = remembered("menu-narrow");
export async function signOut() {
	await authClient.signOut();
	window.location.replace("/");
}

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
	const { pathname, href, search } = useLocation();
	const path = pathname.replace(/\/$/, "");
	const icons =
		useSyncExternalStore(narrow.subscribe, narrow.read, () => "") === "yes";
	// What the open screen says of its pages.
	const [said, tell] = useState("{}");
	const drawer = useRef<HTMLDialogElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new page closes it
	useEffect(() => drawer.current?.close(), [href]);
	const { data } = useQuery({
		queryKey: ["menu", user.id, access.officeId],
		queryFn: () => menuCounts(),
		refetchInterval: 60000,
		retry: false,
	});
	const notices = data?.notices ?? 0;
	const here = placeOf([...groups, account], path)?.item;
	const count = (here && data?.places[here.to]) ?? 0;
	const place = useMemo(
		() => ({
			place: here && { ...here, count },
			notice: <LimitQuestion account={user.id} />,
			tell,
		}),
		[here, count, user.id],
	);
	const menu = {
		groups,
		item: here,
		search,
		said: useMemo((): Said => JSON.parse(said), [said]),
		counts: { ...data?.places, "/app/notifications": notices },
	};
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
					<Jump groups={[...groups, account]} />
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
				<Menu {...menu} />
				<button
					type="button"
					className="workspace-link mt-0.5"
					onClick={signOut}
				>
					<IconLogout size={18} aria-hidden />
					Sign out
				</button>
			</dialog>
			<div className="flex min-w-0">
				<div
					className={`sticky top-(--bar) flex h-[calc(100dvh-var(--bar))] shrink-0 flex-col overflow-y-auto border-r bg-sidebar p-2 max-md:hidden print:hidden ${icons ? "w-14" : "w-60"}`}
				>
					<Menu {...menu} icons={icons} />
					<button
						type="button"
						className="icon-button mt-auto"
						aria-pressed={icons}
						aria-label="Show icons only"
						title={icons ? "Show names" : "Show icons only"}
						onClick={() => narrow.write(icons ? "no" : "yes")}
					>
						{icons ? (
							<IconLayoutSidebarLeftExpand size={18} aria-hidden />
						) : (
							<IconLayoutSidebarLeftCollapse size={18} aria-hidden />
						)}
					</button>
				</div>
				<PlaceContext value={place}>
					{bare ? children : <Section>{children}</Section>}
				</PlaceContext>
			</div>
		</div>
	);
}
