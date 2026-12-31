import {
	type EditorDocument,
	textToDocument,
} from "@formless63/editor-core/model";
import { RenderDocument } from "@formless63/editor-renderer";
import { Community } from "../meetings/community";
import "@formless63/editor-renderer/styles.css";
import {
	IconArrowUpRight,
	IconFiles,
	IconHome,
	IconMail,
	IconReportMoney,
} from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { sections } from "./input";
import type { publicSite } from "./site.functions";

type Site = Awaited<ReturnType<typeof publicSite>>;
type Entry = Site["entries"][number];
export const panel =
	"min-w-0 space-y-3 rounded-xl border bg-card p-4 text-sm text-card-foreground";
export const heading =
	"text-xl font-semibold tracking-tight text-emerald-950 dark:text-emerald-100";
export const field =
	"mt-1 block w-full min-w-0 rounded-lg border bg-background px-3 py-2 text-sm text-foreground";
export const button =
	"inline-flex items-center justify-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm font-medium text-card-foreground hover:bg-muted disabled:opacity-50";
export const primary =
	"inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50";
export function Body({ text }: { text: string }) {
	if (!text) return null;
	return (
		<div className="max-w-full overflow-auto [overflow-wrap:anywhere] [&_a]:underline">
			<RenderDocument document={textToDocument(text) as EditorDocument} />
		</div>
	);
}
function EntryView({ row }: { row: Entry }) {
	const content = (
		<>
			<Body text={row.body} />
			{row.email && (
				<a
					href={`mailto:${row.email}`}
					className="inline-flex break-all font-medium underline"
				>
					{row.email}
				</a>
			)}
		</>
	);
	if (row.section === "faq")
		return (
			<details className="space-y-2 py-3">
				<summary className="cursor-pointer font-medium">{row.title}</summary>
				{content}
			</details>
		);
	return (
		<article className="space-y-2 py-3">
			<h3 className="text-lg font-semibold">{row.title}</h3>
			{row.publishedAt && (
				<p className="text-xs text-muted-foreground">
					Effective{" "}
					{new Date(row.startsAt ?? row.publishedAt).toLocaleDateString(
						"en-US",
					)}{" "}
					· Version {row.revision}
				</p>
			)}
			{content}
		</article>
	);
}
export function FormsList({ entries }: { entries: Entry[] }) {
	return (
		<ul className="divide-y">
			{entries
				.filter((e) => e.section === "form")
				.map((form) => (
					<li key={form.id}>
						<Link
							to="/forms/$id"
							params={{ id: form.id }}
							className="flex items-center justify-between gap-3 py-3 text-sm hover:underline"
						>
							<span>
								<strong>{form.title}</strong>
								{form.endsAt && (
									<span className="block text-muted-foreground">
										Closes {new Date(form.endsAt).toLocaleString("en-US")}
									</span>
								)}
							</span>
							<IconArrowUpRight size={18} aria-hidden />
						</Link>
					</li>
				))}
		</ul>
	);
}
const groups = ["news", "faq", "contact", "closing", "form"] as const;
export function PublicHome({ site }: { site: Site }) {
	const [search, setSearch] = useState("");
	const term = search.trim().toLowerCase();
	function clearFilter() {
		if (search) setSearch("");
	}
	const visible = site.entries.filter((row) =>
		[row.title, row.body, row.email].some((v) =>
			v.toLowerCase().includes(term),
		),
	);
	const news = site.entries.find((r) => r.section === "news");
	const home = site.entries.find((r) => r.section === "home");
	const has = (section: string) =>
		site.entries.some((row) => row.section === section);
	return (
		<section className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
			<Community data={site} />
			{site.entries
				.filter((row) => row.section === "urgent")
				.map((row) => (
					<div
						key={row.id}
						className="rounded-lg border-l-4 border-amber-600 bg-amber-50 px-4 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-50"
					>
						<EntryView row={row} />
						{row.endsAt && (
							<p className="pb-3">
								Until {new Date(row.endsAt).toLocaleString("en-US")}
							</p>
						)}
					</div>
				))}
			<div className="space-y-4 rounded-2xl bg-emerald-950 p-6 text-emerald-50 dark:border dark:border-emerald-900">
				<div className="flex items-start gap-3">
					<IconHome className="mt-1 shrink-0" size={26} aria-hidden />
					<h1 className="text-3xl font-semibold leading-tight tracking-tight">
						{site.name || "Commons Console"}
					</h1>
				</div>
				{home && (
					<div className="space-y-1">
						<h2 className="font-semibold">{home.title}</h2>
						<Body text={home.body} />
					</div>
				)}
				{news && (
					<Link
						to="/"
						hash="news"
						onClick={clearFilter}
						className="block border-t border-emerald-700 pt-4 text-sm hover:underline"
					>
						<strong>Latest notice</strong> · {news.title}
					</Link>
				)}
			</div>
			<nav
				aria-label="Association"
				className="grid grid-cols-2 gap-2 text-center"
			>
				<Link className={button} to="/app/resident" hash="billing">
					<IconReportMoney size={17} aria-hidden />
					Pay dues
				</Link>
				<a href="#account-step" className={button}>
					Sign in
				</a>
				<Link to="/records" className={button}>
					<IconFiles size={17} aria-hidden />
					Find documents
				</Link>
				<Link to="/" hash="contact" className={button} onClick={clearFilter}>
					<IconMail size={17} aria-hidden />
					Contact the board
				</Link>
				<Link to="/" hash="closing" className={button} onClick={clearFilter}>
					Request closing information
				</Link>
				{has("form") && (
					<Link to="/" hash="form" className={button} onClick={clearFilter}>
						Forms
					</Link>
				)}
			</nav>
			{groups.some(has) && (
				<input
					type="search"
					className={field}
					aria-label="Search public information"
					placeholder="Search public information"
					value={search}
					onChange={(e) => setSearch(e.target.value)}
				/>
			)}
			{groups.map((key) => {
				const rows = visible.filter((r) => r.section === key);
				const service = key === "contact" || key === "closing";
				const forms = service
					? visible.filter((r) => r.section === "form" && r.template === key)
					: [];
				if (!rows.length && !forms.length && (!service || term)) return null;
				return (
					<section key={key} id={key} className={panel}>
						<h2 className={heading}>
							{key === "form" ? "Forms" : sections[key]}
						</h2>
						{!rows.length && !forms.length && (
							<p>
								{key === "contact"
									? "Board contact details have not been published."
									: "Closing instructions have not been published."}
							</p>
						)}
						{!!forms.length && <FormsList entries={forms} />}
						{key === "form" ? (
							<FormsList entries={rows} />
						) : (
							<div className="divide-y">
								{rows.map((row) => (
									<EntryView row={row} key={row.id} />
								))}
							</div>
						)}
					</section>
				);
			})}
			{term &&
				!visible.some((row) => groups.some((key) => row.section === key)) && (
					<p>No matching public information.</p>
				)}
		</section>
	);
}
