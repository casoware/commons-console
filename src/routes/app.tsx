import {
	IconBuildingCommunity,
	IconChevronDown,
	IconLogout,
	IconMenu2,
} from "@tabler/icons-react";
import {
	createFileRoute,
	Link,
	Outlet,
	redirect,
	useLoaderData,
	useLocation,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { ThemeSelector } from "#/components/theme-selector";
import { accessContext } from "#/features/access/access.functions";
import { screenRefusal } from "#/features/access/screens";
import { OfficeSelector } from "#/features/access/selector";
import { getCurrentUser } from "#/features/account/account.functions";
import { ConfirmDialog } from "#/features/account/confirm";
import { associationStatus } from "#/features/association/association.functions";
import { navigationFor } from "#/features/navigation";
import { LimitBanner } from "#/features/outbound/limited";
import { authClient } from "#/lib/auth-client";
import { safeInternalRedirect } from "#/lib/safe-redirect";

export const Route = createFileRoute("/app")({
	beforeLoad: async ({ location }) => {
		const user = await getCurrentUser();
		if (!user)
			throw redirect({
				to: "/sign-in",
				search: { redirect: safeInternalRedirect(location.href) },
			});
		const [administration, access] = await Promise.all([
			associationStatus(),
			accessContext(),
		]);
		return { user, administration, access };
	},
	component: AppShell,
});

function AppShell() {
	const { user, administration, access } = Route.useRouteContext();
	const community = useLoaderData({ from: "__root__" })?.name;
	const groups = navigationFor(access, administration);
	const path = useLocation({ select: (at) => at.pathname.replace(/\/$/, "") });
	const refusal = screenRefusal(path, access.actions);
	const here =
		groups
			.flatMap((group) => group.items)
			.find(({ to }) => path === to || path.startsWith(`${to}/`))?.label ??
		(path === "/app" ? "Overview" : "Menu");
	const links = (
		<>
			<Link
				to="/app"
				activeOptions={{ exact: true }}
				className="workspace-link"
			>
				<span>Overview</span>
			</Link>
			{groups.map((group) => (
				<section key={group.title}>
					<h2 className="px-3 pb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
						{group.title}
					</h2>
					{group.items.map(({ to, label, icon: Icon }) => (
						<Link key={to} to={to} className="workspace-link">
							<Icon size={17} aria-hidden />
							{label}
						</Link>
					))}
				</section>
			))}
		</>
	);
	// Refresh the entire view when authority changes. Discard cached records
	// even when a replacement office still has some of the same actions.
	useEffect(() => {
		let active = true;
		const refresh = async () => {
			if (document.visibilityState !== "visible") return;
			try {
				const current = await accessContext();
				if (active && JSON.stringify(access) !== JSON.stringify(current))
					window.location.replace("/app");
			} catch {
				if (active && navigator.onLine) window.location.reload();
			}
		};
		const timer = window.setInterval(refresh, 30000);
		document.addEventListener("visibilitychange", refresh);
		return () => {
			active = false;
			window.clearInterval(timer);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, [access]);
	return (
		<div className="min-h-screen text-foreground">
			<a
				href="#main"
				className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-20 focus:rounded-lg focus:bg-card focus:p-3"
			>
				Skip to content
			</a>
			<header className="theme-strip border-b bg-sidebar">
				<div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-6">
					<div className="min-w-0 flex-1">
						<Link
							to="/app"
							className="inline-flex max-w-full items-center gap-2.5 font-semibold text-sidebar-foreground"
						>
							<span className="hidden size-9 shrink-0 place-items-center rounded-xl bg-sidebar-primary text-sidebar-primary-foreground min-[24rem]:grid">
								<IconBuildingCommunity size={22} aria-hidden />
							</span>
							<span className="min-w-0 [overflow-wrap:anywhere]">
								{community || access.displayName || "Commons Console"}
							</span>
						</Link>
					</div>
					{/* On a phone the office takes a line of its own. */}
					<div className="order-last w-full min-w-0 empty:hidden sm:order-none sm:w-auto">
						<OfficeSelector access={access} />
					</div>
					<div className="flex shrink-0 items-center gap-2">
						<ThemeSelector />
						<Link
							to="/app/security"
							className="max-w-52 truncate text-sm font-medium text-primary hover:underline"
						>
							<span className="sm:hidden">Account</span>
							<span className="hidden sm:inline">{user.name}</span>
						</Link>
						<button
							className="grid size-10 place-items-center rounded-lg border hover:bg-muted"
							type="button"
							aria-label="Sign out"
							onClick={async () => {
								await authClient.signOut();
								window.location.replace("/");
							}}
						>
							<IconLogout size={18} aria-hidden />
						</button>
					</div>
				</div>
			</header>
			<div className="mx-auto grid max-w-7xl grid-cols-1 md:grid-cols-[224px_minmax(0,1fr)]">
				{/* On a phone the page comes first, and the menu opens over it. */}
				<details
					// A new page starts with a closed menu.
					key={path}
					className="relative z-10 border-b bg-sidebar md:hidden"
				>
					<summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 text-sm font-medium [&::-webkit-details-marker]:hidden">
						<IconMenu2 size={18} aria-hidden />
						<span className="sr-only">Menu, now on</span>
						{here}
						<IconChevronDown
							size={16}
							aria-hidden
							className="ml-auto text-muted-foreground"
						/>
					</summary>
					<nav
						aria-label="Workspace"
						className="absolute inset-x-0 top-full max-h-[75vh] space-y-4 overflow-y-auto border-b bg-sidebar p-3 shadow-lg"
					>
						{links}
					</nav>
				</details>
				<aside className="hidden min-h-[calc(100vh-5rem)] border-r p-4 md:block">
					<nav aria-label="Workspace" className="space-y-5">
						{links}
					</nav>
				</aside>
				<main
					id="main"
					tabIndex={-1}
					className="min-w-0 px-4 py-6 focus:outline-none md:p-8"
				>
					<LimitBanner account={user.id} />
					{refusal ? <p role="alert">{refusal}</p> : <Outlet />}
				</main>
			</div>
			<ConfirmDialog email={user.email} authenticator={user.authenticator} />
		</div>
	);
}
