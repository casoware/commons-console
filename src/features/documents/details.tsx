import {
	IconArrowLeft,
	IconDownload,
	IconEye,
	IconHome,
	IconPencil,
	IconUpload,
	IconX,
} from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useState } from "react";
import { at, type LibrarySearch } from "./address";
import { type Audience, audienceWords, readers, widens } from "./audience";
import { AudienceMark, audienceIcons, audienceInk } from "./audience-mark";
import type { OpenDocument } from "./browse.server";
import { useDesk } from "./desk";
import { findDocumentHomes } from "./documents.functions";
import { categories, categoryNames } from "./input";
import { datesOf, FileMark, you } from "./list";
import { fileAddress, kindOf, sizeOf } from "./names";
import { Preview } from "./preview";
import { button, count, day, plain, primary } from "./styles";

type Version = OpenDocument["versions"][number];
type Release = Version["history"][number];
const live = (release: Release) =>
	!!release.publishedAt && !release.withdrawnAt;

function Part({ title, children }: { title: string; children: ReactNode }) {
	const id = useId();
	return (
		<section aria-labelledby={id} className="space-y-2 border-t px-4 py-3">
			<h3
				id={id}
				className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
			>
				{title}
			</h3>
			{children}
		</section>
	);
}

/** The document that is open, beside the list it is in. */
export function Details({
	open: doc,
	back,
}: {
	open: OpenDocument;
	back: { path: string; search: LibrarySearch };
}) {
	const { open, uploads, data } = useDesk();
	const [preview, setPreview] = useState<Version>();
	const folder = data.tree.find((one) => one.id === doc.folderId);
	const releases = doc.versions.flatMap((version) => version.history);
	const leave = at(back.path, back.search);
	return (
		<article className="text-sm" aria-label={doc.name}>
			<header className="space-y-3 px-4 pt-3 pb-4">
				<div className="flex items-start gap-2">
					<Link
						{...leave}
						className="icon-button -ml-2 @3xl:hidden"
						aria-label="Back to the list"
					>
						<IconArrowLeft size={18} aria-hidden />
					</Link>
					<span className="mt-2 text-muted-foreground">
						<FileMark name={doc.name} size={20} />
					</span>
					<h2 className="min-w-0 flex-1 pt-1.5 text-base font-semibold break-words">
						{doc.name}
					</h2>
					<Link
						{...leave}
						className="icon-button -mr-2 @max-3xl:hidden"
						aria-label="Close the details"
						title="Close"
					>
						<IconX size={18} aria-hidden />
					</Link>
				</div>
				<div className="flex flex-wrap gap-2">
					<a
						className={primary}
						href={fileAddress(doc.path)}
						download
						aria-label={`Download ${doc.name}, version ${doc.version}`}
					>
						<IconDownload size={16} aria-hidden />
						Download
					</a>
					<button
						type="button"
						className={button}
						onClick={() => setPreview(doc.versions[0])}
					>
						<IconEye size={16} aria-hidden />
						Preview
					</button>
					{doc.canAppend && (
						<>
							<label
								className={`${button} cursor-pointer focus-within:outline-2 focus-within:outline-ring`}
							>
								<IconUpload size={16} aria-hidden />
								New version
								<input
									type="file"
									className="sr-only"
									onChange={(event) => {
										if (event.target.files?.length)
											uploads.add(event.target.files, null, doc.id);
										event.target.value = "";
									}}
								/>
							</label>
							<button
								type="button"
								className={button}
								onClick={() =>
									open({
										kind: "rename",
										id: doc.id,
										name: doc.name,
										folder: false,
									})
								}
							>
								<IconPencil size={16} aria-hidden />
								Rename
							</button>
							<button
								type="button"
								className={button}
								onClick={() =>
									open({
										kind: "move",
										load: { folders: [], documents: [doc] },
									})
								}
							>
								Move to…
							</button>
						</>
					)}
				</div>
				<p className="text-muted-foreground">
					{[
						kindOf(doc.name),
						sizeOf(doc.byteCount),
						`Version ${doc.version}`,
						categoryNames[doc.category as keyof typeof categoryNames],
						datesOf(doc),
					]
						.filter(Boolean)
						.join(" · ")}
				</p>
			</header>
			<Reach doc={doc} releases={releases} folder={folder?.audience} />
			{doc.managed && doc.audience === "board" && (
				<Homes doc={doc} releases={releases} />
			)}
			<Earlier doc={doc} releases={releases} />
			<Part title="Versions">
				<ul className="divide-y">
					{doc.versions.map((version) => {
						const open = [
							...new Set(version.history.filter(live).map(readers)),
						].join(", ");
						return (
							<li
								key={version.versionId}
								className="flex items-start gap-2 py-1.5"
							>
								<div className="min-w-0 flex-1">
									<p className="break-words">
										<strong>Version {version.version}</strong>
										{version.fileName !== doc.name && ` · ${version.fileName}`}
									</p>
									<p className="text-muted-foreground">
										{[
											day(version.createdAt),
											version.author,
											sizeOf(version.byteCount),
											doc.managed && (open ? `Open to ${open}` : "Board only"),
											datesOf({ ...doc, ...version }),
										]
											.filter(Boolean)
											.join(" · ")}
									</p>
								</div>
								<button
									type="button"
									className="icon-button"
									aria-label={`Preview version ${version.version}`}
									title="Preview"
									onClick={() => setPreview(version)}
								>
									<IconEye size={16} aria-hidden />
								</button>
								<a
									className="icon-button"
									href={fileAddress(doc.path, version.version)}
									download
									aria-label={`Download version ${version.version}`}
									title="Download"
								>
									<IconDownload size={16} aria-hidden />
								</a>
							</li>
						);
					})}
				</ul>
			</Part>
			{doc.canAppend && <Keeping key={doc.versionId} doc={doc} />}
			{doc.managed && <History doc={doc} releases={releases} />}
			{preview && (
				<Preview
					name={
						doc.versions.length > 1
							? `${doc.name}, version ${preview.version}`
							: doc.name
					}
					fileName={preview.fileName}
					href={fileAddress(doc.path, preview.version)}
					close={() => setPreview(undefined)}
				/>
			)}
		</article>
	);
}

/** Who can see it, and the three choices for somebody who may change that. */
function Reach({
	doc,
	releases,
	folder,
}: {
	doc: OpenDocument;
	releases: Release[];
	folder?: Audience;
}) {
	const { open, share } = useDesk();
	const [busy, setBusy] = useState(false);
	if (!doc.managed)
		return (
			<Part title="Who can see it">
				{doc.shared ? (
					<p className="flex items-center gap-2">
						<IconHome size={16} className="text-chart-5" aria-hidden />
						Shared with {you(doc)}
						{doc.history[0]?.home && `, ${doc.history[0].home}`}
					</p>
				) : (
					<p>
						<AudienceMark audience={doc.audience} word className="mr-1.5" />
						{audienceWords[doc.audience].who}
					</p>
				)}
			</Part>
		);
	const open_ = releases.filter(
		(release) =>
			live(release) &&
			!release.ended &&
			["public", "member", "household"].includes(release.audience),
	);
	// Open in an earlier version only.
	const before = open_.filter(
		(release) =>
			release.versionId !== doc.versionId &&
			!open_.some(
				(other) =>
					other.versionId === doc.versionId &&
					other.audience === release.audience &&
					other.propertyId === release.propertyId,
			),
	);
	const shown = open_.find((release) => release.audience === doc.audience);
	const version = doc.versions.find(
		(one) => one.versionId === shown?.versionId,
	);
	const differs = folder && folder !== doc.audience;
	return (
		<Part title="Who can see it">
			<fieldset
				className="grid grid-cols-3 rounded-lg border p-0.5"
				disabled={!doc.canPublish}
			>
				<legend className="sr-only">Who can see it</legend>
				{(["board", "member", "public"] as const).map((audience) => {
					const Mark = audienceIcons[audience];
					const on = doc.audience === audience;
					return (
						<button
							key={audience}
							type="button"
							aria-pressed={on}
							title={audienceWords[audience].who}
							className={`flex min-h-8 items-center justify-center gap-1.5 rounded-md ${on ? "bg-sidebar-accent font-semibold" : "text-muted-foreground enabled:hover:bg-muted"}`}
							onClick={() =>
								!on &&
								open({
									kind: "audience",
									to: audience,
									what: { documentIds: [doc.id] },
								})
							}
						>
							<Mark
								size={16}
								className={on ? audienceInk[audience] : ""}
								aria-hidden
							/>
							{audienceWords[audience].name}
						</button>
					);
				})}
			</fieldset>
			<p>
				{audienceWords[doc.audience].who}
				{doc.homes > 0 && ", and the homes below"}.
			</p>
			{differs && (
				<p className="text-muted-foreground">
					Not the same as its folder, which is {audienceWords[folder].name}.
					{widens(doc.audience, folder) &&
						" It stays closed until somebody opens it here."}
				</p>
			)}
			{version && !version.inEffect && (
				<p>
					<strong>Outside its dates.</strong> Only the board can open it now.
				</p>
			)}
			{before.length > 0 && (
				<div className="rounded-lg bg-muted px-3 py-2">
					<p>
						Version {doc.version} is only for the board. Version{" "}
						{Math.max(...before.map((release) => release.version))} stays open
						to {[...new Set(before.map(readers))].join(", ")}.
					</p>
					{doc.canPublish && (
						<button
							type="button"
							className={`${button} mt-2`}
							disabled={busy}
							onClick={async () => {
								setBusy(true);
								await share(
									{
										action: "renew",
										versionId: doc.versionId,
										releaseIds: open_
											.filter((r) => r.versionId !== doc.versionId)
											.map((r) => r.id),
									},
									`Version ${doc.version} is open to them now.`,
								);
								setBusy(false);
							}}
						>
							Open version {doc.version} to them
						</button>
					)}
				</div>
			)}
		</Part>
	);
}

/** One or more homes that can open a Board document too. */
function Homes({ doc, releases }: { doc: OpenDocument; releases: Release[] }) {
	const { scope, share } = useDesk();
	const [adding, setAdding] = useState(false);
	const [words, setWords] = useState("");
	const [busy, setBusy] = useState(false);
	const homes = new Map<string, Release>();
	for (const release of releases)
		if (live(release) && release.propertyId && !homes.has(release.propertyId))
			homes.set(release.propertyId, release);
	const found = useQuery({
		queryKey: ["documents", "homes", scope, words.trim()],
		queryFn: () => findDocumentHomes({ data: { query: words } }),
		enabled: adding,
		gcTime: 0,
		retry: false,
	});
	const act = async (input: Parameters<typeof share>[0], done: string) => {
		setBusy(true);
		const ok = await share(input, done);
		setBusy(false);
		return ok;
	};
	if (!homes.size && !doc.canPublish) return null;
	return (
		<Part title="Shared with homes">
			{homes.size > 0 && (
				<ul className="divide-y">
					{[...homes].map(([propertyId, release]) => (
						<li key={propertyId} className="flex items-center gap-2 py-1">
							<IconHome
								size={16}
								className="shrink-0 text-chart-5"
								aria-hidden
							/>
							<span className="min-w-0 flex-1 break-words">
								{release.home}
								<span className="block text-muted-foreground">
									{release.ended
										? "Sold since. Nobody there can open it."
										: release.publishedAt &&
											`Since ${day(release.publishedAt)}`}
								</span>
							</span>
							{doc.canPublish && (
								<button
									type="button"
									className={plain}
									disabled={busy}
									aria-label={`Stop sharing with ${release.home}`}
									onClick={() =>
										act(
											{ action: "revoke", documentId: doc.id, propertyId },
											`${release.home} cannot open it any more.`,
										)
									}
								>
									Stop sharing
								</button>
							)}
						</li>
					))}
				</ul>
			)}
			{doc.canPublish &&
				(adding ? (
					<div className="space-y-2">
						<label className="block">
							Street address
							<input
								// biome-ignore lint/a11y/noAutofocus: opened to type the address
								autoFocus
								type="search"
								className="field block w-full"
								value={words}
								onChange={(event) => setWords(event.target.value)}
							/>
						</label>
						<ul
							className="max-h-52 divide-y overflow-y-auto rounded-lg border"
							aria-label="Homes"
						>
							{found.data?.map((home) => (
								<li key={home.id}>
									<button
										type="button"
										className="flex w-full items-baseline gap-2 px-3 py-1.5 text-left hover:bg-muted disabled:opacity-50"
										disabled={busy || homes.get(home.id)?.ended === false}
										onClick={async () => {
											if (
												await act(
													{
														action: "share",
														versionId: doc.versionId,
														propertyId: home.id,
													},
													`Shared with ${home.address}.`,
												)
											) {
												setAdding(false);
												setWords("");
											}
										}}
									>
										<span className="min-w-0 flex-1">{home.address}</span>
										<span className="text-muted-foreground">
											{home.people
												? count(home.people, "person", "people")
												: "Nobody approved yet"}
										</span>
									</button>
								</li>
							))}
							{found.data?.length === 0 && (
								<li className="px-3 py-1.5">No home with this address.</li>
							)}
							{found.isError && (
								<li className="px-3 py-1.5" role="alert">
									Homes unavailable.
								</li>
							)}
						</ul>
						<button
							type="button"
							className={plain}
							onClick={() => setAdding(false)}
						>
							Cancel
						</button>
					</div>
				) : (
					<button
						type="button"
						className={button}
						title="The approved people of that home see it under Shared with my home."
						onClick={() => setAdding(true)}
					>
						<IconHome size={16} aria-hidden />
						Share with a home
					</button>
				))}
		</Part>
	);
}

/** What was released to committees, officers or one person before the tree. */
function Earlier({
	doc,
	releases,
}: {
	doc: OpenDocument;
	releases: Release[];
}) {
	const { share } = useDesk();
	const [busy, setBusy] = useState(false);
	const act = async (action: "publish" | "withdraw", releaseId: string) => {
		setBusy(true);
		await share(
			{ action, releaseId },
			action === "publish" ? "Published." : "Withdrawn.",
		);
		setBusy(false);
	};
	const rows = releases.filter(
		(release) =>
			!release.withdrawnAt &&
			(!release.publishedAt ||
				!["public", "member", "household"].includes(release.audience)),
	);
	if (!doc.managed || !rows.length) return null;
	return (
		<Part title="Earlier releases">
			<ul className="divide-y">
				{rows.map((release) => (
					<li key={release.id} className="flex items-center gap-3 py-1">
						<span className="min-w-0 flex-1">
							{readers(release)}
							<span className="block text-muted-foreground">
								Version {release.version} ·{" "}
								{release.publishedAt
									? `Published ${day(release.publishedAt)}`
									: "Approved, not published"}
							</span>
						</span>
						{doc.canPublish && !release.publishedAt && (
							<button
								type="button"
								className={plain}
								disabled={busy}
								aria-label={`Publish to ${readers(release)}`}
								onClick={() => act("publish", release.id)}
							>
								Publish
							</button>
						)}
						{doc.canPublish && (
							<button
								type="button"
								className={plain}
								disabled={busy}
								aria-label={`Withdraw from ${readers(release)}`}
								onClick={() => act("withdraw", release.id)}
							>
								Withdraw
							</button>
						)}
					</li>
				))}
			</ul>
		</Part>
	);
}

/** The kind of record, the dates in effect and the reminder. */
function Keeping({ doc }: { doc: OpenDocument }) {
	const { change } = useDesk();
	const [busy, setBusy] = useState(false);
	const released = doc.history.some(live);
	return (
		<details className="border-t px-4 py-3">
			<summary className="cursor-pointer font-medium">
				Kind of record, dates and reminder
			</summary>
			<form
				className="mt-3 space-y-3"
				onSubmit={async (event) => {
					event.preventDefault();
					const values = new FormData(event.currentTarget);
					const text = (name: string, before: string | null) =>
						String(values.get(name) ?? before ?? "");
					setBusy(true);
					await change(
						{
							action: "details",
							versionId: doc.versionId,
							category: text("category", doc.category) as "other",
							effectiveOn: text("effectiveOn", doc.effectiveOn),
							expiresOn: text("expiresOn", doc.expiresOn),
							remindOn: text("remindOn", doc.remindOn),
						},
						"Saved.",
					);
					setBusy(false);
				}}
			>
				<label className="block">
					Kind of record
					<select
						name="category"
						className="field block w-full"
						defaultValue={doc.category}
					>
						{categories.map((category) => (
							<option key={category} value={category}>
								{categoryNames[category]}
							</option>
						))}
					</select>
				</label>
				<div className="grid grid-cols-2 gap-3">
					<label>
						In effect from
						<input
							type="date"
							name="effectiveOn"
							className="field block w-full"
							defaultValue={doc.effectiveOn ?? ""}
							disabled={released}
						/>
					</label>
					<label title="On this day nobody but the board can open it any more.">
						Ends on
						<input
							type="date"
							name="expiresOn"
							className="field block w-full"
							defaultValue={doc.expiresOn ?? ""}
							disabled={released}
						/>
					</label>
					<label title="Needs the day on which it ends. Comes before that day.">
						Remind the board on
						<input
							type="date"
							name="remindOn"
							className="field block w-full"
							defaultValue={doc.remindOn ?? ""}
						/>
					</label>
				</div>
				{released && (
					<p className="text-muted-foreground">
						The dates decide who can open it, so they stay as long as this
						version is open to others.
					</p>
				)}
				<button type="submit" className={button} disabled={busy}>
					Save
				</button>
			</form>
		</details>
	);
}

function History({
	doc,
	releases,
}: {
	doc: OpenDocument;
	releases: Release[];
}) {
	const rows = [
		...doc.versions.map((version) => ({
			id: version.versionId,
			at: version.createdAt,
			person: version.author,
			text: `Version ${version.version} added`,
		})),
		...releases.flatMap((release) => {
			const who = `version ${release.version} ${release.propertyId ? "for" : "to"} ${readers(release)}`;
			return [
				...(release.publishedAt
					? [
							{
								id: `${release.id} open`,
								at: new Date(release.publishedAt).toISOString(),
								person: release.publisher,
								text: `Opened ${who}`,
							},
						]
					: []),
				...(release.withdrawnAt
					? [
							{
								id: `${release.id} closed`,
								at: new Date(release.withdrawnAt).toISOString(),
								person: release.withdrawer,
								text: `Closed ${who}${release.reason ? `. Reason: ${release.reason}` : ""}`,
							},
						]
					: []),
			];
		}),
		...doc.changes,
	].sort((a, b) => (a.at < b.at ? 1 : -1));
	return (
		<details className="border-t px-4 py-3">
			<summary className="cursor-pointer font-medium">History</summary>
			<ol className="mt-2 divide-y">
				{rows.map((row) => (
					<li key={row.id} className="py-1.5">
						{row.text}
						<span className="block text-muted-foreground">
							{[day(row.at), row.person].filter(Boolean).join(" · ")}
						</span>
					</li>
				))}
			</ol>
		</details>
	);
}
