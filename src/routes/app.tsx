import {
	IconBell,
	IconFiles,
	IconFolder,
	IconLogout,
	IconSparkles,
} from "@tabler/icons-react";
import {
	createFileRoute,
	Link,
	Outlet,
	redirect,
} from "@tanstack/react-router";
import { ThemeSelector } from "#/components/theme-selector";
import { getCurrentUser } from "#/features/projects/projects.functions";
import { authClient } from "#/lib/auth-client";
import { safeInternalRedirect } from "#/lib/safe-redirect";

export const Route = createFileRoute("/app")({
	beforeLoad: async ({ location }) => {
		const user = await getCurrentUser();
		if (!user)
			throw redirect({
				to: "/",
				search: { redirect: safeInternalRedirect(location.href) },
			});
		return { user };
	},
	component: AppShell,
});

function AppShell() {
	const { user } = Route.useRouteContext();
	return (
		<div className="min-h-screen bg-muted/30 text-foreground">
			<header className="border-b bg-background">
				<div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
					<Link
						to="/app/projects"
						className="flex items-center gap-2 font-semibold"
					>
						<IconSparkles size={20} /> Commons Console
					</Link>
					<div className="flex items-center gap-3">
						<ThemeSelector />
						<Link
							to="/app/security"
							className="text-sm font-medium hover:underline"
						>
							<span className="sm:hidden">Account</span>
							<span className="hidden sm:inline">{user.email}</span>
						</Link>
						<button
							type="button"
							aria-label="Sign out"
							className="rounded-lg border p-2"
							onClick={async () => {
								await authClient.signOut();
								window.location.href = "/";
							}}
						>
							<IconLogout size={18} />
						</button>
					</div>
				</div>
			</header>
			<div className="mx-auto grid max-w-6xl md:grid-cols-[190px_1fr]">
				<aside className="border-r p-4 max-md:border-b">
					<nav className="space-y-1">
						<Link
							to="/app/documents"
							className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium hover:bg-accent"
							activeProps={{ className: "bg-accent" }}
						>
							<IconFiles size={18} aria-hidden /> Documents
						</Link>
						<Link
							to="/app/payments"
							className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium hover:bg-accent"
						>
							Payments
						</Link>
						<Link
							to="/app/transfers"
							className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium hover:bg-accent"
						>
							Import / Export
						</Link>
						<Link
							to="/app/notifications"
							className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium hover:bg-accent"
							activeProps={{ className: "bg-accent" }}
						>
							<IconBell size={18} /> Notifications
						</Link>
						<Link
							to="/app/projects"
							className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium hover:bg-accent"
							activeProps={{ className: "bg-accent" }}
						>
							<IconFolder size={18} /> Projects
						</Link>
					</nav>
				</aside>
				<main className="min-w-0 p-5 md:p-8">
					<Outlet />
				</main>
			</div>
		</div>
	);
}
