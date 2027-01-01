import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useBlocker, useRouter } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { PageView } from "./page-view";
import {
	type Change,
	defaultLayout,
	defaultPages,
	type Layout,
	layoutContent,
	type MenuPage,
	type Page,
	type PageContent,
	pageContent,
	pageList,
	pagePaths,
} from "./pages";
import type { EditorState } from "./pages.server";
import { button, heading, panel, primary } from "./published";
import {
	Arrange,
	type Choices,
	type Item,
	PageFields,
	TextField,
	WordsField,
} from "./section-editor";
import { SiteShell } from "./shell";
import { changePage, previewPage, readPages } from "./site.functions";
import { Workspace } from "./workspace";

export const views = {
	pages: "Pages",
	menu: "Menu and footer",
	posts: "Posts and alerts",
} as const;
export type View = keyof typeof views;
const tab =
	"rounded-lg border px-3 py-2 text-sm font-medium hover:bg-muted aria-[current=page]:border-primary aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground";
const names: Record<Page, string> = {
	home: "Home",
	about: "About the community",
	news: "News",
	events: "Events and meetings",
	documents: "Documents",
	resale: "Buying and selling",
	contact: "Contact",
};
type Revision = EditorState["revisions"][number];
// The version on the site, the draft if there is one, and what an editor
// starts from.
function versions(state: EditorState, page: Page | "layout") {
	const all = state.revisions.filter((row) => row.page === page);
	const draft = all.find((row) => !row.publishedAt);
	const live = all.find((row) => row.publishedAt);
	return { draft, live, history: all.filter((row) => row.publishedAt) };
}
const when = (value: Date) =>
	new Date(value).toLocaleString("en-US", {
		dateStyle: "medium",
		timeStyle: "short",
	});

export function Website({
	view,
	page,
	scope,
}: {
	view: View;
	page: Page;
	scope: string;
}) {
	const query = useQuery({
		queryKey: ["site-pages", scope],
		queryFn: () => readPages(),
		gcTime: 0,
		retry: false,
		// A refresh in the background must not replace what somebody is writing.
		refetchOnWindowFocus: false,
	});
	const state = query.data;
	return (
		<section className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
			<header className="flex flex-wrap items-center justify-between gap-3">
				<h1 className={heading}>Website</h1>
				<a className={button} href="/">
					Open the website
				</a>
			</header>
			<nav aria-label="Website parts" className="flex flex-wrap gap-2">
				{(Object.keys(views) as View[]).map((key) => (
					<Link
						key={key}
						to="/app/website"
						search={{ view: key }}
						className={tab}
						aria-current={key === view ? "page" : undefined}
					>
						{views[key]}
					</Link>
				))}
			</nav>
			{view === "posts" ? (
				<Workspace forms={false} scope={scope} />
			) : query.isError ? (
				<p role="alert">Editor unavailable.</p>
			) : !state ? (
				<p role="status">Loading…</p>
			) : (
				<>
					{!state.open && (
						<p className={`${panel} border-l-4 border-l-warning`}>
							The public website is closed now. Visitors see only the sign-in
							screen. You can still prepare pages.
						</p>
					)}
					{view === "menu" ? (
						<MenuEditor state={state} />
					) : (
						<>
							<nav
								aria-label="Page to edit"
								className="flex flex-wrap gap-2 border-t pt-4"
							>
								{pageList.map((key) => {
									const { draft } = versions(state, key);
									return (
										<Link
											key={key}
											to="/app/website"
											search={{ view: "pages", page: key }}
											className={tab}
											aria-current={key === page ? "page" : undefined}
										>
											{names[key]}
											{draft && (
												<span className="font-normal text-muted-foreground">
													{" "}
													· draft
												</span>
											)}
										</Link>
									);
								})}
							</nav>
							<PageEditor key={page} page={page} state={state} />
						</>
					)}
				</>
			)}
		</section>
	);
}

// Saving, publishing and going back work the same for a page and the menu.
function Versions<T extends PageContent | Layout>({
	page,
	state,
	content,
	check,
	save,
	reset,
	preview,
	note,
	children,
}: {
	page: Page | "layout";
	state: EditorState;
	content: T;
	check: () => string | undefined;
	save: (base: string | null) => Change;
	// Start again from what is stored.
	reset: () => void;
	preview: { content: PageContent; layout: Layout; home: boolean };
	note?: string;
	children: ReactNode;
}) {
	const client = useQueryClient();
	const router = useRouter();
	const { draft, live, history } = versions(state, page);
	const [saved, setSaved] = useState(() => JSON.stringify(content));
	const [showing, setShowing] = useState(false);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const dirty = JSON.stringify(content) !== saved;
	useBlocker({
		shouldBlockFn: () =>
			dirty && !window.confirm("Leave without saving your changes?"),
		enableBeforeUnload: () => dirty,
	});
	async function send(change: Change) {
		const result = await changePage({ data: change });
		if (!result.ok) throw new Error(result.message);
		return result.id;
	}
	async function run(done: string, work: () => Promise<unknown>) {
		setBusy(true);
		setError("");
		try {
			await work();
			// The menu version names the header this screen shows.
			if (page === "layout") await router.invalidate();
			toast.success(done);
			return true;
		} catch (error) {
			setError(
				error instanceof Error ? error.message : "The change was not saved.",
			);
			return false;
		} finally {
			await client.invalidateQueries({ queryKey: ["site-pages"] });
			setBusy(false);
		}
	}
	async function store() {
		const problem = check();
		if (problem) throw new Error(problem);
		const text = JSON.stringify(content);
		const id = await send(save((draft ?? live)?.id ?? null));
		setSaved(text);
		return id;
	}
	return (
		<div className="space-y-4">
			<div
				className={`${panel} flex flex-wrap items-center justify-between gap-3 space-y-0!`}
			>
				<p role="status">
					{dirty
						? "You have changes that are not saved."
						: draft
							? `Draft saved ${when(draft.createdAt)} by ${draft.author}. Visitors see ${live ? "the published version" : "the standard text"}.`
							: live?.publishedAt
								? `Published ${when(live.publishedAt)} by ${live.author}.`
								: "This is the standard text. Nobody has changed it yet."}
					{note && ` ${note}`}
				</p>
				<div className="flex flex-wrap gap-2">
					<button
						type="button"
						className={button}
						aria-pressed={showing}
						onClick={() => {
							const problem = showing ? undefined : check();
							setError(problem ?? "");
							if (!problem) setShowing(!showing);
						}}
					>
						{showing ? "Back to editing" : "Preview"}
					</button>
					<button
						type="button"
						className={button}
						disabled={busy || !dirty}
						onClick={() => run("Draft saved", store)}
					>
						Save draft
					</button>
					<button
						type="button"
						className={primary}
						disabled={busy || (!dirty && !draft)}
						onClick={() =>
							run("Published", async () => {
								const id = dirty ? await store() : draft?.id;
								if (id) await send({ action: "publish", id });
							})
						}
					>
						Publish
					</button>
				</div>
			</div>
			{error && (
				<p role="alert" className="font-medium text-destructive">
					{error}
				</p>
			)}
			{showing ? <Preview {...preview} /> : children}
			{(draft || history.length > 0) && (
				<details className={`${panel} space-y-0!`}>
					<summary className="cursor-pointer text-base font-semibold">
						Versions
					</summary>
					<ul className="divide-y">
						{draft && (
							<li className="flex flex-wrap items-center justify-between gap-3 py-3">
								<span>
									Draft · {when(draft.createdAt)} · {draft.author}
								</span>
								<button
									type="button"
									className={button}
									disabled={busy}
									onClick={async () => {
										if (!window.confirm("Delete this draft?")) return;
										if (
											await run("Draft deleted", () =>
												send({ action: "discard", id: draft.id }),
											)
										)
											reset();
									}}
								>
									Delete draft
								</button>
							</li>
						)}
						{history.map((row: Revision) => (
							<li
								key={row.id}
								className="flex flex-wrap items-center justify-between gap-3 py-3"
							>
								<span>
									{row.publishedAt && when(row.publishedAt)} · {row.author}
									{row.id === live?.id && <strong> · On the site now</strong>}
								</span>
								{row.id !== live?.id && (
									<button
										type="button"
										className={button}
										disabled={busy || dirty || !!draft}
										title={
											dirty || draft
												? "Publish or delete your draft first"
												: undefined
										}
										onClick={async () => {
											if (
												await run("Earlier version published", () =>
													send({ action: "restore", id: row.id }),
												)
											)
												reset();
										}}
									>
										Put this version back
									</button>
								)}
							</li>
						))}
					</ul>
				</details>
			)}
		</div>
	);
}
function Preview({
	content,
	layout,
	home,
}: {
	content: PageContent;
	layout: Layout;
	home: boolean;
}) {
	const [phone, setPhone] = useState(false);
	const query = useQuery({
		queryKey: ["site-preview", content, layout],
		queryFn: () => previewPage({ data: { content, layout } }),
		gcTime: 0,
		retry: false,
	});
	return (
		<div className="space-y-3">
			<div className="flex gap-2">
				{[false, true].map((small) => (
					<button
						key={String(small)}
						type="button"
						className={tab}
						aria-pressed={phone === small}
						aria-current={phone === small ? "page" : undefined}
						onClick={() => setPhone(small)}
					>
						{small ? "Phone" : "Computer"}
					</button>
				))}
			</div>
			{query.isError ? (
				<p role="alert">Preview unavailable.</p>
			) : !query.data ? (
				<p role="status">Loading the preview…</p>
			) : (
				<div
					// Nothing in the preview can be followed or filled in.
					inert
					className={`overflow-hidden rounded-lg border ${phone ? "mx-auto w-[390px] max-w-full" : ""}`}
				>
					<div className={phone ? "" : "[zoom:0.7]"}>
						<SiteShell shell={query.data.shell} signedIn={false}>
							<PageView page={query.data.page} home={home} />
						</SiteShell>
					</div>
				</div>
			)}
		</div>
	);
}
// Names the section a problem is in, because most sections are folded up.
function problem(
	result:
		| ReturnType<typeof pageContent.safeParse>
		| ReturnType<typeof layoutContent.safeParse>,
	rows: { heading: string }[] = [],
) {
	if (result.success) return;
	const [issue] = result.error.issues;
	const at = issue.path[0] === "sections" ? Number(issue.path[1]) : -1;
	const text = issue.path.includes("id")
		? "Choose or upload the photo first."
		: issue.path.at(-1) === "count"
			? "Choose a number from 1 to 20."
			: issue.message;
	return at < 0
		? text
		: `Section ${at + 1}${rows[at]?.heading ? `, ${rows[at].heading}` : ""}: ${text}`;
}
const draftOf = <T,>(
	state: EditorState,
	page: Page | "layout",
	standard: T,
): T => {
	const { draft, live } = versions(state, page);
	return ((draft ?? live)?.content as T | undefined) ?? standard;
};

function PageEditor({ page, state }: { page: Page; state: EditorState }) {
	const start = (from: EditorState) => {
		const { sections, ...head } = draftOf(from, page, defaultPages[page]);
		return {
			head,
			items: sections.map((row): Item => ({ key: crypto.randomUUID(), row })),
		};
	};
	const [value, setValue] = useState(() => start(state));
	const [round, setRound] = useState(0);
	const [again, setAgain] = useState(false);
	// After a draft is deleted or a version put back, start from the new state.
	if (again) {
		setAgain(false);
		setValue(start(state));
		setRound(round + 1);
	}
	const content: PageContent = {
		...value.head,
		sections: value.items.map(({ row }) => row),
	};
	const layout = draftOf(state, "layout", defaultLayout);
	const hidden = !draftLive(state).pages.every(
		(row) => row.page !== page || row.on,
	);
	const choices: Choices = {
		pages: names,
		forms: state.forms,
		library: state.photos,
	};
	return (
		<Versions
			key={round}
			page={page}
			state={state}
			content={content}
			check={() => problem(pageContent.safeParse(content), content.sections)}
			save={(base) => ({ action: "save", page, base, content })}
			reset={() => setAgain(true)}
			preview={{ content, layout, home: page === "home" }}
			note={
				hidden
					? "This page is turned off under Menu and footer."
					: `Its address is ${pagePaths[page]}.`
			}
		>
			<PageFields
				id={page}
				head={value.head}
				setHead={(head) => setValue((old) => ({ ...old, head }))}
				items={value.items}
				setItems={(items) => setValue((old) => ({ ...old, items }))}
				choices={choices}
			/>
		</Versions>
	);
}
const draftLive = (state: EditorState) =>
	(versions(state, "layout").live?.content as Layout | undefined) ??
	defaultLayout;

function MenuEditor({ state }: { state: EditorState }) {
	const [value, setValue] = useState(() =>
		draftOf(state, "layout", defaultLayout),
	);
	const [round, setRound] = useState(0);
	const [again, setAgain] = useState(false);
	if (again) {
		setAgain(false);
		setValue(draftOf(state, "layout", defaultLayout));
		setRound(round + 1);
	}
	const change = (page: MenuPage, next: Partial<Layout["pages"][number]>) =>
		setValue({
			...value,
			pages: value.pages.map((row) =>
				row.page === page ? { ...row, ...next } : row,
			),
		});
	const { footer } = value;
	const setFooter = (next: Partial<Layout["footer"]>) =>
		setValue((old) => ({ ...old, footer: { ...old.footer, ...next } }));
	return (
		<Versions
			key={round}
			page="layout"
			state={state}
			content={value}
			check={() => problem(layoutContent.safeParse(value))}
			save={(base) => ({ action: "arrange", base, content: value })}
			reset={() => setAgain(true)}
			preview={{
				content: draftOf(state, "home", defaultPages.home),
				layout: value,
				home: true,
			}}
		>
			<section className={panel}>
				<h2 className="text-base font-semibold">Header</h2>
				<TextField
					label="Community name"
					length={80}
					value={value.name ?? ""}
					set={(name) => setValue((old) => ({ ...old, name }))}
				/>
				<p className="text-muted-foreground">
					Shown in the header, at sign-in, in the browser tab and in email from
					the application. Leave it empty to show the full name. Invoices and
					the footer keep the full name.
				</p>
			</section>
			<section className={panel}>
				<h2 className="text-base font-semibold">Menu</h2>
				<p className="text-muted-foreground">
					Home always comes first. A page that is turned off has no address
					either.
				</p>
				<ul className="divide-y">
					{value.pages.map((row, index) => (
						<li key={row.page} className="flex flex-wrap items-end gap-3 py-3">
							<label className="flex min-w-48 items-center gap-2 self-center">
								<input
									type="checkbox"
									checked={row.on}
									onChange={(event) =>
										change(row.page, { on: event.target.checked })
									}
								/>
								{names[row.page]}
							</label>
							<div className="min-w-40 flex-1">
								<TextField
									label="Name in the menu"
									length={60}
									value={row.label}
									set={(label) => change(row.page, { label })}
								/>
							</div>
							<Arrange
								name={row.label}
								index={index}
								count={value.pages.length}
								move={(by) => {
									const pages = [...value.pages];
									pages.splice(index + by, 0, ...pages.splice(index, 1));
									setValue({ ...value, pages });
								}}
							/>
						</li>
					))}
				</ul>
			</section>
			<section className={panel}>
				<h2 className="text-base font-semibold">Footer</h2>
				<WordsField
					id="footer"
					label="Text"
					value={footer.text}
					set={(text) => setFooter({ text })}
				/>
				<div className="flex flex-wrap gap-x-5 gap-y-2">
					{(
						[
							["address", "Mailing address"],
							["email", "Association email"],
						] as const
					).map(([key, label]) => (
						<label key={key} className="flex items-center gap-2">
							<input
								type="checkbox"
								checked={footer[key]}
								onChange={(event) => setFooter({ [key]: event.target.checked })}
							/>
							{label}
						</label>
					))}
				</div>
				<p className="text-muted-foreground">
					Both come from Association settings.
				</p>
			</section>
		</Versions>
	);
}
