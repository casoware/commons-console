import {
	IconAlertTriangle,
	IconArrowRight,
	IconBuildingCommunity,
	IconMenu2,
	IconUser,
} from "@tabler/icons-react";
import { Link, useLoaderData } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ThemeSelector } from "#/components/theme-selector";
import type { Shell } from "./pages.server";
import { Body, primary } from "./published";

// Sizes follow the container, not the window, so the editor can show a page as
// a phone would.
const width = "mx-auto w-full max-w-6xl px-4 @2xl:px-6";
const menuLink =
	"site-link block rounded-md px-3 py-2 text-sm font-medium text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground aria-[current=page]:bg-card";

// The header, menu, alerts and footer around every public screen. Without a
// shell the public site is closed, and only the name shows.
export function SiteShell({
	shell,
	signedIn,
	current,
	children,
}: {
	shell: Shell | null;
	signedIn: boolean;
	// The preview has no address of its own.
	current?: string;
	children: ReactNode;
}) {
	const known = useLoaderData({ from: "__root__" })?.name;
	const name = shell?.name || known || "Commons Console";
	const account = signedIn
		? { to: "/app" as const, label: "Member area" }
		: { to: "/sign-in" as const, label: "Sign in" };
	const links = shell?.menu.map((row) => (
		<Link
			key={row.page}
			to={row.path}
			className={menuLink}
			aria-current={current === row.path ? "page" : undefined}
		>
			{row.label}
		</Link>
	));
	return (
		<div className="@container flex min-h-dvh flex-col bg-background text-foreground [overflow-wrap:anywhere]">
			<a
				href="#main"
				className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-20 focus:rounded-lg focus:bg-card focus:p-3"
			>
				Skip to content
			</a>
			<header className="theme-strip relative z-10 border-b bg-sidebar">
				<div
					className={`${width} flex items-center justify-between gap-2 py-3 @2xl:gap-4`}
				>
					<Link
						to="/"
						className="inline-flex min-w-0 items-center gap-2 text-sidebar-foreground @2xl:gap-2.5"
					>
						{shell?.logo ? (
							<img
								src="/api/site-image?logo"
								alt=""
								className="hidden size-9 shrink-0 rounded-md object-contain @sm:block @2xl:size-10"
							/>
						) : (
							<span className="hidden size-9 shrink-0 place-items-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground @sm:grid @2xl:size-10">
								<IconBuildingCommunity size={24} aria-hidden />
							</span>
						)}
						<span className="min-w-0 font-serif text-sm font-bold leading-tight @[22rem]:text-base @2xl:text-lg">
							{name}
						</span>
					</Link>
					{!!links?.length && (
						<nav
							aria-label="Website"
							className="ml-auto hidden shrink-0 @5xl:flex"
						>
							{links}
						</nav>
					)}
					<div className="flex shrink-0 items-center gap-1.5 @2xl:gap-2">
						<ThemeSelector />
						{/* A narrow bar has room for the words "Sign in" only. */}
						<Link
							to={account.to}
							title={signedIn ? account.label : undefined}
							className={`${primary} h-10 min-w-10 whitespace-nowrap @max-2xl:px-3`}
						>
							{signedIn ? (
								<>
									<IconUser size={20} className="@xl:hidden" aria-hidden />
									<span className="sr-only @xl:not-sr-only">
										{account.label}
									</span>
								</>
							) : (
								account.label
							)}
						</Link>
						{!!links?.length && (
							<details className="@5xl:hidden">
								<summary className="grid size-10 cursor-pointer list-none place-items-center rounded-lg border bg-card [&::-webkit-details-marker]:hidden">
									<IconMenu2 size={20} aria-hidden />
									<span className="sr-only">Menu</span>
								</summary>
								<nav
									// A new page starts with a closed menu.
									key={current}
									aria-label="Website"
									className="absolute inset-x-0 top-full space-y-1 border-y bg-sidebar p-4 shadow-lg"
								>
									{links}
								</nav>
							</details>
						)}
					</div>
				</div>
			</header>
			{shell?.alerts.map((row) => (
				<aside
					key={row.id}
					aria-label="Urgent notice"
					className="alert-bar border-b"
				>
					<div className={`${width} flex gap-3 py-3 text-sm`}>
						<IconAlertTriangle
							className="mt-0.5 shrink-0"
							size={20}
							aria-hidden
						/>
						<div className="min-w-0">
							<p className="font-bold">{row.title}</p>
							<Body text={row.body} />
							{row.until && <p className="opacity-90">Until {row.until}</p>}
						</div>
					</div>
				</aside>
			))}
			<main id="main" tabIndex={-1} className="flex-1 focus:outline-none">
				{children}
			</main>
			<footer className="mt-12 border-t bg-sidebar text-sm text-sidebar-foreground">
				{/* The columns are adapted from a Tailark footer. */}
				<div
					className={`${width} grid gap-x-10 gap-y-8 py-10 @2xl:grid-cols-2 @4xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,2fr)]`}
				>
					<div className="space-y-2 @2xl:max-@4xl:col-span-2">
						<p className="text-balance font-serif text-lg font-bold">
							{shell?.fullName || name}
						</p>
						{shell?.footer.text && <Body text={shell.footer.text} />}
					</div>
					{(shell?.footer.address || shell?.footer.email) && (
						<div className="space-y-2">
							{shell.footer.address && (
								<address className="whitespace-pre-line not-italic">
									{shell.footer.address}
								</address>
							)}
							{shell.footer.email && (
								<a
									className="inline-block text-primary underline"
									href={`mailto:${shell.footer.email}`}
								>
									{shell.footer.email}
								</a>
							)}
						</div>
					)}
					<nav aria-label="Footer" className="@4xl:col-start-3">
						<ul className="grid grid-cols-2 gap-x-8 gap-y-1">
							{shell?.menu.map((row) => (
								<li key={row.page}>
									<Link
										to={row.path}
										className="inline-block py-1 hover:underline"
									>
										{row.label}
									</Link>
								</li>
							))}
							<li>
								<Link
									to={account.to}
									className="inline-block py-1 hover:underline"
								>
									{account.label}
								</Link>
							</li>
						</ul>
					</nav>
				</div>
			</footer>
		</div>
	);
}
// The title and the lead of a public page.
export function PageHeading({
	title,
	children,
}: {
	title: string;
	children?: ReactNode;
}) {
	return (
		<div className="space-y-3">
			<h1 className="text-3xl font-bold leading-tight tracking-tight @2xl:text-4xl">
				{title}
			</h1>
			{children}
		</div>
	);
}
// A public screen outside the editable pages keeps the same frame and width.
export function PublicScreen({
	frame,
	current,
	narrow,
	children,
}: {
	frame: { shell: Shell | null; signedIn: boolean };
	current?: string;
	narrow?: boolean;
	children: ReactNode;
}) {
	return (
		<SiteShell {...frame} current={current}>
			<div
				className={`mx-auto w-full space-y-4 px-4 py-8 @2xl:px-6 ${narrow ? "max-w-2xl" : "max-w-6xl"}`}
			>
				{children}
			</div>
		</SiteShell>
	);
}
export const arrow = <IconArrowRight size={17} aria-hidden />;
