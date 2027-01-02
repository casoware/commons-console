import {
	IconChevronRight,
	IconCircleCheck,
	IconCircleDashed,
	IconDots,
	IconFolderPlus,
	IconSearch,
	IconUpload,
} from "@tabler/icons-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { Section, Toolbar } from "#/components/section";
import { Pane } from "#/components/split-view";
import {
	FileUploadDropzone,
	FileUploadTrigger,
} from "#/components/ui/file-upload";
import { limitText } from "../protection/model";
import { at, type LibrarySearch } from "./address";
import { type Audience, audiences, audienceWords, widens } from "./audience";
import { audienceIcons } from "./audience-mark";
import { DeskContext, type Place, useDesk, useDrop, useLibrary } from "./desk";
import { Details } from "./details";
import { exportDocuments, openEarlierEvidence } from "./documents.functions";
import {
	categories,
	categoryNames,
	type EvidenceKind,
	type View,
} from "./input";
import { Contents, datesOf } from "./list";
import { LibraryNav } from "./sidebar";
import { button, count, plain, primary } from "./styles";
import { UploadPanel } from "./upload";
import { Windows } from "./windows";

const viewNames: Record<View, string> = {
	shared: "Shared with my home",
	open: "Open to others",
	due: "Reminders due",
	checklist: "Checklist",
	evidence: "Earlier evidence",
};

/** The documents of the association: folders beside a list and its details. */
export function Library({
	scope,
	path,
	search,
}: {
	// The account and the office, so that nothing stays from another context.
	scope: string;
	path?: string;
	search: LibrarySearch;
}) {
	const desk = useLibrary(scope, path, search);
	const { query, data } = desk;
	if (!data)
		return (
			<Section wide>
				{query.isError ? (
					<p role="alert">
						{limitText(query.error) ?? "Documents unavailable."}{" "}
						<button
							type="button"
							className={plain}
							onClick={() => query.refetch()}
						>
							Refresh
						</button>
					</p>
				) : (
					<p role="status">Loading documents…</p>
				)}
			</Section>
		);
	return (
		<DeskContext value={{ ...desk, data }}>
			<Page />
		</DeskContext>
	);
}

function Page() {
	const { data, search, uploads, name } = useDesk();
	const { open, tree } = data;
	const { view, q } = search;
	const folderId = data.at?.folderId ?? null;
	const folder = tree.find((place) => place.id === folderId);
	const plainFolder = !view && !q;
	const title = q
		? `Results for “${q}”`
		: view
			? viewNames[view]
			: !data.at
				? "Not available"
				: (folder?.name ?? "All documents");
	const drop = useDrop(folderId, plainFolder && !!data.at);
	return (
		<Section here={title} flush wide nav={<LibraryNav current={folderId} />}>
			<div className="@container min-w-0">
				<div
					className={
						open ? "@3xl:grid @3xl:grid-cols-[minmax(0,1fr)_24rem]" : ""
					}
				>
					<Pane
						className={`relative ${open ? "@max-3xl:hidden" : ""} ${drop.over ? "bg-primary/5 outline-2 outline-primary -outline-offset-2" : ""}`}
						{...drop.props}
					>
						<Heading title={title} folder={plainFolder ? folder : undefined} />
						{plainFolder && !data.at ? (
							<p className="p-4 text-sm">
								There is nothing here that you can open. It may have been moved
								or closed.
							</p>
						) : (
							<Body folder={folder} />
						)}
					</Pane>
					{open && (
						<Pane className="@3xl:border-l">
							<Details
								key={open.id}
								open={open}
								back={{
									path: view || q ? "" : (folder?.path ?? ""),
									search,
								}}
							/>
						</Pane>
					)}
				</div>
			</div>
			<Windows />
			<div className="sticky bottom-3 z-20 h-0">
				<UploadPanel uploads={uploads} name={name} />
			</div>
		</Section>
	);
}

function Heading({ title, folder }: { title: string; folder?: Place }) {
	const { data, search, open, uploads } = useDesk();
	const { rights, tree } = data;
	const navigate = useNavigate();
	const plainFolder = !search.view && !search.q && !!data.at;
	const above: Place[] = [];
	for (
		let one = tree.find((place) => place.id === folder?.parentId);
		one;
		one = tree.find((place) => place.id === one?.parentId)
	)
		above.unshift(one);
	return (
		<div className="sticky top-0 z-10 bg-background">
			<header className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-3 pb-2">
				<div className="mr-auto min-w-0">
					{folder && (
						<nav
							aria-label="Folders above"
							className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground"
						>
							<Link {...at("")} className="hover:underline">
								All documents
							</Link>
							{above.map((place) => (
								<span key={place.id} className="flex items-center gap-1">
									<IconChevronRight size={12} aria-hidden />
									<Link {...at(place.path)} className="hover:underline">
										{place.name}
									</Link>
								</span>
							))}
						</nav>
					)}
					<h1 className="text-xl font-semibold break-words">{title}</h1>
				</div>
				{folder && <FolderAudience folder={folder} />}
				{plainFolder && rights.folders && (
					<button
						type="button"
						className={button}
						onClick={() =>
							open({ kind: "create", parentId: folder?.id ?? null })
						}
					>
						<IconFolderPlus size={16} aria-hidden />
						New folder
					</button>
				)}
				{plainFolder && rights.add && (
					<FileUploadTrigger
						className={primary}
						title="Or drop files on the list or on a folder. 16 MiB for each file."
						onFiles={(files) => uploads.add(files, folder?.id ?? null)}
					>
						<IconUpload size={16} aria-hidden />
						Add files
					</FileUploadTrigger>
				)}
				{folder && rights.folders && <FolderMenu folder={folder} />}
			</header>
			<Toolbar label="Search" className="px-4 pb-2">
				<form
					key={search.q}
					className="flex min-w-0 flex-1 items-center gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						const q = String(new FormData(event.currentTarget).get("q")).trim();
						if (q.length === 1) toast.error("Enter at least two characters.");
						else void navigate(at("", q ? { q } : {}));
					}}
				>
					<IconSearch size={16} className="text-muted-foreground" aria-hidden />
					<input
						type="search"
						name="q"
						aria-label="Search all documents"
						placeholder="Search all documents"
						maxLength={256}
						defaultValue={search.q}
						className="field min-w-0 flex-1 @md:max-w-80"
					/>
					{search.q && (
						<Link {...at("")} className={plain}>
							Clear
						</Link>
					)}
				</form>
				{rights.export && plainFolder && !folder && <ExportIndex />}
			</Toolbar>
		</div>
	);
}

/** Who sees the folder, as a choice for those who may change it. */
function FolderAudience({ folder }: { folder: Place }) {
	const { data, open } = useDesk();
	const { name, who } = audienceWords[folder.audience];
	if (!data.board) return null;
	const Mark = audienceIcons[folder.audience];
	return (
		<label
			className="flex items-center gap-1.5 text-sm"
			title={`${name}: ${who}. What is in the folder keeps its own setting.`}
		>
			<Mark size={16} aria-hidden />
			<span className="sr-only">Who can see this folder</span>
			<select
				className="field"
				value={folder.audience}
				disabled={!data.rights.publish}
				onChange={(event) =>
					open({
						kind: "audience",
						to: event.target.value as Audience,
						what: { folderId: folder.id },
					})
				}
			>
				{audiences.map((audience) => (
					<option key={audience} value={audience}>
						{audienceWords[audience].name}
					</option>
				))}
			</select>
		</label>
	);
}
function FolderMenu({ folder }: { folder: Place }) {
	const { open, change } = useDesk();
	const [shown, setShown] = useState(false);
	const item = "block w-full rounded-md px-3 py-1.5 text-left hover:bg-muted";
	const act = (work: () => unknown) => () => {
		setShown(false);
		void work();
	};
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: leaving the menu closes it
		<div
			className="relative text-sm"
			onBlur={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget)) setShown(false);
			}}
			onKeyDown={(event) => {
				if (event.key === "Escape") setShown(false);
			}}
		>
			<button
				type="button"
				className="icon-button"
				aria-expanded={shown}
				aria-label="More for this folder"
				title="More for this folder"
				onClick={() => setShown(!shown)}
			>
				<IconDots size={18} aria-hidden />
			</button>
			{shown && (
				<div className="absolute right-0 z-20 mt-1 w-44 rounded-lg border bg-card p-1 shadow-lg">
					<button
						type="button"
						className={item}
						onClick={act(() =>
							open({
								kind: "rename",
								id: folder.id,
								name: folder.name,
								folder: true,
							}),
						)}
					>
						Rename
					</button>
					<button
						type="button"
						className={item}
						onClick={act(() =>
							open({
								kind: "move",
								load: { folders: [folder], documents: [] },
							}),
						)}
					>
						Move to…
					</button>
					{[false, true].map((down) => (
						<button
							key={String(down)}
							type="button"
							className={item}
							onClick={act(() =>
								change({ action: "order", id: folder.id, down }),
							)}
						>
							{down ? "Move down" : "Move up"}
						</button>
					))}
					<button
						type="button"
						className={item}
						onClick={act(() => open({ kind: "remove", folder }))}
					>
						Remove
					</button>
				</div>
			)}
		</div>
	);
}

function Body({ folder }: { folder?: Place }) {
	const { data, search, open, uploads } = useDesk();
	const { view, q } = search;
	if (view === "checklist" && !q) return <Checklist />;
	if (view === "evidence" && !q) return <Evidence />;
	const across = !!(q || view);
	const folders = across
		? []
		: data.tree.filter((place) => place.parentId === (folder?.id ?? null));
	// Less open than the folder around them, which a move or an upload leaves.
	const closed = folder
		? data.rows.filter(
				(row) => row.canPublish && widens(row.audience, folder.audience),
			)
		: [];
	return (
		<>
			{!across && folder && closed.length > 0 && (
				<div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted px-4 py-2 text-sm">
					<p className="mr-auto">
						{closed.length === 1
							? "1 document here opens"
							: `${closed.length} documents here open`}{" "}
						to fewer people than the folder, which is{" "}
						{audienceWords[folder.audience].name}.
					</p>
					<button
						type="button"
						className={button}
						onClick={() =>
							open({
								kind: "audience",
								to: folder.audience,
								what: { documentIds: closed.map((row) => row.documentId) },
							})
						}
					>
						Review and make {audienceWords[folder.audience].name}…
					</button>
				</div>
			)}
			{folders.length || data.rows.length ? (
				<Contents
					key={`${view} ${q} ${folder?.id}`}
					folders={folders}
					rows={data.rows}
					around={folder?.audience}
					places={across}
					keep={search}
					openId={data.open?.id}
					note={
						view === "due"
							? (row) => (
									<span className="block pl-6 text-xs text-muted-foreground">
										{datesOf(row)}
									</span>
								)
							: undefined
					}
				/>
			) : !q && !view && data.rights.add ? (
				// The list around it takes the files, so it only says so.
				<div className="p-4">
					<FileUploadDropzone
						label="This folder is empty. Drop files here or choose them."
						onFiles={(files) => uploads.add(files, folder?.id ?? null)}
					/>
				</div>
			) : (
				<p className="p-4 text-sm text-muted-foreground">
					{q
						? "Nothing found. Search looks at names, and for the board at kinds of record too."
						: view === "due"
							? "No reminder is due."
							: view
								? "No documents here."
								: "No documents here yet."}
				</p>
			)}
			{q && data.total > data.rows.length && (
				<p className="border-t px-4 py-2 text-sm">
					The {data.rows.length} best of {data.total} results. Add a word to
					find fewer.
				</p>
			)}
			<Pages />
		</>
	);
}
function Pages() {
	const { data, search, query } = useDesk();
	const page = search.page ?? 1;
	if (page === 1 && !data.more) return null;
	const to = (next: number) =>
		at(data.open ? data.path : (data.path ?? ""), {
			...search,
			page: next > 1 ? next : undefined,
		});
	return (
		<nav
			aria-label="Pages"
			className="flex items-center justify-end gap-3 border-t px-4 py-2 text-sm"
		>
			{page > 1 && (
				<Link {...to(page - 1)} className={button}>
					Previous
				</Link>
			)}
			<span aria-busy={query.isPlaceholderData}>
				Page {page} of {Math.ceil(data.total / data.size) || 1}
			</span>
			{data.more && (
				<Link {...to(page + 1)} className={button}>
					Next
				</Link>
			)}
		</nav>
	);
}

/** Which kinds of record somebody besides the board can open now. */
function Checklist() {
	const { data } = useDesk();
	return (
		<div className="max-w-xl space-y-3 p-4 text-sm">
			<p>
				Records that associations usually open to their members. A document
				counts when it is released and in effect.
			</p>
			<ul className="divide-y">
				{categories
					.filter((category) => category !== "other")
					.map((category) => {
						const there = data.checklist.includes(category);
						return (
							<li key={category} className="flex items-center gap-2 py-2">
								{there ? (
									<IconCircleCheck
										size={18}
										className="text-success"
										aria-hidden
									/>
								) : (
									<IconCircleDashed
										size={18}
										className="text-muted-foreground"
										aria-hidden
									/>
								)}
								<span className="mr-auto">{categoryNames[category]}</span>
								{there ? "Available" : "Missing"}
							</li>
						);
					})}
			</ul>
		</div>
	);
}

const evidenceNames: Record<EvidenceKind, string> = {
	recovery: "Account recovery",
	property: "Property records",
	journal: "Journal entries",
	statement: "Bank reconciliations",
	invoice: "Invoices",
	proxy: "Proxies",
	contact: "Calls and letters",
	task: "Checklist updates",
	matter: "Matters",
	certificate: "Election certificates",
};
/** For a superuser: evidence from before it followed the record it is for. */
function Evidence() {
	const { data, refresh } = useDesk();
	const [busy, setBusy] = useState(false);
	return (
		<div className="max-w-xl space-y-3 p-4 text-sm">
			<p>
				Evidence from before the upgrade opens only for the person who added it.
				Let it follow its record, and everybody with the right to that record
				can open it. This cannot be undone.
			</p>
			<ul className="divide-y">
				{data.rights.evidence.map(({ kind, count: files }) => (
					<li key={kind} className="flex items-center gap-3 py-2">
						<span className="mr-auto">
							{kind && evidenceNames[kind]} · {count(files, "file")}
						</span>
						<button
							type="button"
							className={button}
							disabled={busy}
							onClick={async () => {
								if (!kind) return;
								setBusy(true);
								const result = await openEarlierEvidence({
									data: { kind },
								}).catch(() => ({
									ok: false as const,
									message: "The change was not saved.",
								}));
								if (result.ok) {
									toast.success("It follows its records now.");
									await refresh();
								} else toast.error(result.message);
								setBusy(false);
							}}
						>
							Follow its record
						</button>
					</li>
				))}
			</ul>
		</div>
	);
}

function ExportIndex() {
	return (
		<button
			type="button"
			className={button}
			title="A list of all documents with their folders, versions and dates"
			onClick={async () => {
				try {
					const rows = await exportDocuments();
					if (!rows.length) throw new Error();
					const link = document.createElement("a");
					link.href = URL.createObjectURL(
						new Blob([JSON.stringify(rows, null, 2)], {
							type: "application/json",
						}),
					);
					link.download = "document-index.json";
					link.click();
					setTimeout(() => URL.revokeObjectURL(link.href), 1000);
				} catch {
					toast.error("No records available for export.");
				}
			}}
		>
			Export the index
		</button>
	);
}
