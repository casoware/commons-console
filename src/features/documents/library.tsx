import {
	IconArrowLeft,
	IconDownload,
	IconHistory,
	IconUpload,
} from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	type FormEvent,
	lazy,
	Suspense,
	useEffect,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import type { z } from "zod";
import { limitText } from "../protection/model";
import {
	changeRelease,
	exportDocuments,
	listDocuments,
	listPublicDocuments,
	readOptions,
} from "./documents.functions";
import {
	categories,
	details,
	type LibraryInput,
	type releaseInput,
	shared,
} from "./input";
import { Keepers } from "./keepers";
import { OtherReleases } from "./other-releases";
import { button, card, field, primary } from "./styles";
import { type Audience, audienceNames, readers, sharedKeeper } from "./words";

const Pdf = lazy(() => import("./pdf"));
const date = (value: Date | string) =>
	new Date(value).toLocaleDateString("en-US");
type Row = Awaited<ReturnType<typeof listDocuments>>["rows"][number];
type Options = Awaited<ReturnType<typeof readOptions>>;
const url = (row: Row) => `/api/documents?version=${row.versionId}`;

function Preview({ row, close }: { row: Row; close: () => void }) {
	const ref = useRef<HTMLDialogElement>(null);
	const [result, setResult] = useState<Blob | string>();
	useEffect(() => {
		const dialog = ref.current;
		dialog?.showModal();
		const controller = new AbortController();
		async function load() {
			const response = await fetch(url(row), {
				signal: controller.signal,
				cache: "no-store",
			});
			if (!response.ok) throw new Error();
			const blob = await response.blob();
			if ((await blob.slice(0, 5).text()) === "%PDF-")
				setResult(new Blob([blob], { type: "application/pdf" }));
			else if (/\.(txt|md|csv)$/i.test(row.name))
				setResult(
					(await blob.slice(0, 128 * 1024).text()) +
						(blob.size > 128 * 1024 ? "\n… Preview limited to 128 KB." : ""),
				);
			else
				setResult(
					"No preview for this format. Download the document to open it.",
				);
		}
		load().catch(() => {
			if (!controller.signal.aborted)
				setResult("Preview unavailable. Check your access.");
		});
		return () => {
			controller.abort();
			dialog?.close();
		};
	}, [row]);
	return (
		<dialog
			ref={ref}
			className="m-auto max-h-[94dvh] w-[min(94vw,56rem)] rounded-xl border bg-card p-4 text-foreground backdrop:bg-black/50"
			onCancel={close}
			aria-labelledby="preview-name"
		>
			<header className="mb-3 flex items-center justify-between gap-2">
				<h2 id="preview-name" className="break-all font-semibold">
					{row.name}
				</h2>
				<button type="button" className={button} onClick={close}>
					Close
				</button>
			</header>
			{result === undefined ? (
				<p role="status">Loading preview…</p>
			) : typeof result === "string" ? (
				<pre className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
					{result}
				</pre>
			) : (
				<Suspense fallback={<p>Opening PDF…</p>}>
					<Pdf source={result} name={row.name} />
				</Suspense>
			)}
		</dialog>
	);
}

// Say in words who can open this version now.
function reach(row: Row) {
	const open = row.history.filter((r) => r.publishedAt && !r.withdrawnAt);
	const keeper = row.held
		? "you"
		: (row.keeper ?? "offices that manage documents");
	if (!open.length) return `Private draft. Only ${keeper} can open it.`;
	const names = open.map(readers).join("; ");
	return row.inEffect
		? `Can be opened by: ${names}`
		: `Released to ${names}, but outside its dates. Only ${keeper} can open it now.`;
}

function Publication({ row, options }: { row: Row; options?: Options }) {
	const client = useQueryClient();
	const [busy, setBusy] = useState(false);
	const [target, setTarget] = useState<string>("individual");
	async function change(data: z.infer<typeof releaseInput>) {
		setBusy(true);
		try {
			const result = await changeRelease({ data });
			if (!result.ok) {
				toast.error(result.message);
				return;
			}
			await client.invalidateQueries({ queryKey: ["documents"] });
			toast.success("Publication history updated.");
		} catch {
			toast.error("The change was not saved. Refresh and try again.");
		} finally {
			setBusy(false);
		}
	}
	const choices = (kind: "officer" | "committee") => (
		<optgroup label={kind === "officer" ? "Officers" : "Committees"}>
			<option value={kind}>{audienceNames[kind]}</option>
			{options?.offices
				.filter((office) => office.kind === kind)
				.map((office) => (
					<option key={office.id} value={`${kind} ${office.id}`}>
						{office.title}
					</option>
				))}
		</optgroup>
	);
	return (
		<div className="space-y-2">
			{row.stopped.map((r) => (
				<p key={r.id} className="rounded-lg bg-muted px-3 py-2">
					<strong>Version {r.version} was withdrawn</strong> from {readers(r)}
					{r.withdrawnAt && ` on ${date(r.withdrawnAt)}`} by {r.withdrawer}.
					Reason: {r.reason}
				</p>
			))}
			{row.history.map((r) => (
				<div
					key={r.id}
					className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2"
				>
					<div>
						<strong>{readers(r)}</strong> ·{" "}
						{r.withdrawnAt
							? `Withdrawn ${date(r.withdrawnAt)}`
							: r.publishedAt
								? `Published ${date(r.publishedAt)}`
								: "Approved, not published yet"}
						{r.approver && (
							<p className="text-muted-foreground">
								Approved by {r.approver} · {date(r.approvedAt)}
								{r.publisher && ` · Published by ${r.publisher}`}
								{r.withdrawer && ` · Withdrawn by ${r.withdrawer}`}
							</p>
						)}
						{r.reason && <p>Reason for withdrawal: {r.reason}</p>}
					</div>
					{row.canPublish && !r.withdrawnAt && (
						<div className="flex flex-wrap items-center gap-2">
							{!r.publishedAt && (
								<button
									type="button"
									className={primary}
									disabled={busy}
									aria-label={`Publish to ${readers(r)}`}
									onClick={() =>
										change({
											action: "publish",
											versionId: row.versionId,
											releaseId: r.id,
										})
									}
								>
									Publish
								</button>
							)}
							<button
								type="button"
								className={button}
								disabled={busy}
								aria-label={`Withdraw from ${readers(r)}`}
								onClick={() =>
									change({
										action: "withdraw",
										versionId: row.versionId,
										releaseId: r.id,
									})
								}
							>
								Withdraw
							</button>
						</div>
					)}
				</div>
			))}
			{row.canPublish && (
				<details>
					<summary className="cursor-pointer font-medium">
						Approve version {row.version} for an audience
					</summary>
					<form
						className="mt-3 flex flex-wrap items-end gap-2"
						onSubmit={(event) => {
							event.preventDefault();
							const email = String(
								new FormData(event.currentTarget).get("email") ?? "",
							).trim();
							const [audience, officeId] = target.split(" ");
							change({
								action: "approve",
								versionId: row.versionId,
								audience: audience as Audience,
								email,
								officeId,
							});
						}}
					>
						<label>
							Who can open it
							<select
								name="audience"
								className={field}
								value={target}
								onChange={(e) => setTarget(e.target.value)}
							>
								{(["individual", "public", "member", "board"] as const).map(
									(a) => (
										<option key={a} value={a}>
											{audienceNames[a]}
										</option>
									),
								)}
								{choices("officer")}
								{choices("committee")}
							</select>
						</label>
						{target === "individual" && (
							<label>
								Verified account email
								<input className={field} type="email" name="email" required />
							</label>
						)}
						<button className={button} type="submit" disabled={busy}>
							Approve version
						</button>
					</form>
				</details>
			)}
		</div>
	);
}

const refusals: Record<number, string> = {
	403: "The office you act in cannot add documents. Choose another one under Acting as, or ask the administrator.",
	404: "You can no longer add a version to this document. Check the office you act in.",
	413: "That file is larger than 16 MiB.",
	429: "You added many files in a short time. Wait a few minutes, then add the rest.",
};
function Upload({
	documentId,
	options,
	after,
}: {
	documentId?: string;
	options: Options;
	after: () => Promise<void>;
}) {
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = event.currentTarget;
		const values = new FormData(form);
		const files = values
			.getAll("document")
			.filter((v): v is File => v instanceof File);
		if (
			!files.length ||
			files.some((file) => !file.size || file.size > 16 * 1024 * 1024)
		) {
			setMessage("Select nonempty files up to 16 MiB each.");
			return;
		}
		values.delete("document");
		const owner = String(values.get("owner") ?? "");
		values.delete("owner");
		const info = Object.fromEntries(values);
		if (!details.safeParse(info).success) {
			setMessage(
				"Check the dates. Expiry must follow the effective and reminder dates.",
			);
			return;
		}
		setBusy(true);
		let saved = 0;
		try {
			for (const file of files) {
				setMessage(`Uploading ${saved + 1} of ${files.length}…`);
				const response = await fetch("/api/documents", {
					method: "POST",
					body: file,
					headers: {
						"X-File-Name": encodeURIComponent(file.name),
						"X-File-Details": encodeURIComponent(JSON.stringify(info)),
						...(documentId
							? { "X-Document-Id": documentId }
							: { "X-Owning-Office": owner }),
					},
				});
				if (!response.ok) throw new Error(refusals[response.status]);
				saved++;
			}
			form.reset();
			setMessage(
				documentId
					? "Version saved."
					: `${saved} uploaded. Only ${options.offices.find((o) => o.id === owner)?.title ?? "offices that manage documents"} can open them until they are released.`,
			);
		} catch (error) {
			const known =
				error instanceof Error &&
				Object.values(refusals).includes(error.message);
			setMessage(
				`${known && error instanceof Error ? `${error.message} ` : ""}${saved} of ${files.length} confirmed.${known ? "" : " Refresh before retrying the remaining files."}`,
			);
		} finally {
			setBusy(false);
			if (saved) await after();
		}
	}
	return (
		<form onSubmit={submit} className={card}>
			<fieldset className="grid min-w-0 gap-3" disabled={busy}>
				<div className="flex flex-wrap items-end gap-3">
					<label className="min-w-0 flex-1 basis-52 font-medium">
						{documentId ? "Add a new version" : "New private documents"} · 16
						MiB each
						<input
							type="file"
							multiple={!documentId}
							required
							name="document"
							className={`${field} truncate file:mr-3 file:font-semibold`}
						/>
					</label>
					<button className={primary} type="submit">
						<IconUpload size={17} aria-hidden />
						{busy ? "Uploading…" : documentId ? "Save version" : "Upload"}
					</button>
				</div>
				<div className="grid min-w-0 gap-2 sm:grid-cols-2">
					<label>
						Category
						<select name="category" defaultValue="other" className={field}>
							{categories.map((c) => (
								<option value={c} key={c}>
									{c}
								</option>
							))}
						</select>
					</label>
					<label>
						Folder
						<input className={field} name="folder" maxLength={120} />
					</label>
					{!documentId && (
						<label
							className="sm:col-span-2"
							title="Only this office can open drafts, add versions, publish and withdraw. An administrator can move the document later."
						>
							Kept by
							<select
								name="owner"
								defaultValue={options.officeId ?? shared}
								className={field}
							>
								{options.offices
									.filter((office) => office.keeps)
									.map((office) => (
										<option key={office.id} value={office.id}>
											{office.title}
											{office.id === options.officeId && " (your office)"}
										</option>
									))}
								<option value={shared}>{sharedKeeper}</option>
							</select>
						</label>
					)}
				</div>
				<details>
					<summary className="cursor-pointer">
						Effective dates and reminder
					</summary>
					<div className="mt-2 grid min-w-0 gap-2 sm:grid-cols-3">
						<label>
							Effective
							<input name="effectiveOn" type="date" className={field} />
						</label>
						<label>
							Expires at start of
							<input name="expiresOn" type="date" className={field} />
						</label>
						<label>
							Remind on
							<input name="remindOn" type="date" className={field} />
						</label>
					</div>
				</details>
			</fieldset>
			<output aria-live="polite" className="block empty:hidden">
				{message}
			</output>
		</form>
	);
}
export function Library({
	userId,
	officeId,
	canExport = false,
}: {
	userId?: string;
	officeId?: string | null;
	canExport?: boolean;
}) {
	const client = useQueryClient();
	const [ready, setReady] = useState(false);
	useEffect(() => setReady(true), []);
	const [filter, setFilter] = useState<LibraryInput>({ page: 0 });
	const [cursors, setCursors] = useState<(string | undefined)[]>([]);
	const [preview, setPreview] = useState<Row>();
	const { page, documentId } = filter;
	const query = useQuery({
		queryKey: ["documents", userId, officeId, filter],
		queryFn: () =>
			userId
				? listDocuments({ data: filter })
				: listPublicDocuments({ data: filter }),
		gcTime: 0,
		retry: false,
	});
	const data = query.data;
	const { data: options } = useQuery({
		queryKey: ["documents", "options", userId, officeId],
		queryFn: () => readOptions(),
		enabled: !!userId,
		gcTime: 0,
		retry: false,
	});
	function search(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const values = new FormData(event.currentTarget);
		const text = String(values.get("query")).trim();
		if (text.length === 1) {
			toast.error("Enter at least two characters.");
			return;
		}
		const category = categories.find((c) => c === values.get("category"));
		setFilter({
			page: 0,
			query: text || undefined,
			category,
			folder: String(values.get("folder")).trim() || undefined,
			due: values.has("due"),
		});
		setCursors([]);
	}
	async function downloadIndex() {
		try {
			const page = await exportDocuments({ data: filter });
			if (!page.rows.length) throw new Error();
			const link = document.createElement("a");
			link.href = URL.createObjectURL(
				new Blob([JSON.stringify(page.rows, null, 2)], {
					type: "application/json",
				}),
			);
			link.download = "document-index.json";
			link.click();
			setTimeout(() => URL.revokeObjectURL(link.href), 1000);
		} catch {
			toast.error("No records available for export.");
		}
	}
	return (
		<section className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
			{documentId && (
				<button
					className={button}
					type="button"
					onClick={() => setFilter({ page: 0 })}
				>
					<IconArrowLeft size={16} aria-hidden />
					All documents
				</button>
			)}
			<h1 className="text-3xl font-semibold tracking-tight">
				{documentId
					? "Version history"
					: userId
						? "Documents"
						: "Public records"}
			</h1>
			{ready &&
				options?.upload &&
				(!documentId || data?.rows[0]?.canAppend) && (
					<Upload
						documentId={documentId}
						options={options}
						key={documentId ?? "new"}
						after={async () => {
							setFilter({ page: 0, documentId });
							await client.invalidateQueries({ queryKey: ["documents"] });
						}}
					/>
				)}
			{ready && !documentId && (
				<>
					<form onSubmit={search} className={card}>
						<div className="grid min-w-0 items-end gap-2 sm:grid-cols-[1fr_8rem_1fr_auto]">
							<label>
								Search
								<input
									name="query"
									type="search"
									minLength={2}
									maxLength={256}
									className={field}
									placeholder="Name, folder or category"
								/>
							</label>
							<label>
								Category
								<select name="category" className={field}>
									<option value="">All</option>
									{categories.map((c) => (
										<option key={c}>{c}</option>
									))}
								</select>
							</label>
							<label>
								Exact folder
								<input name="folder" maxLength={120} className={field} />
							</label>
							<button type="submit" className={button}>
								Search
							</button>
						</div>
						{userId && (
							<label className="inline-flex items-center gap-2">
								<input type="checkbox" name="due" />
								Only due reminders
							</label>
						)}
					</form>
					{options?.publish && options.officeId && (
						<OtherReleases officeId={options.officeId} />
					)}
					{options?.assign && <Keepers offices={options.offices} />}
					{userId && data && (
						<details className={card}>
							<summary className="cursor-pointer font-medium">
								Published records checklist
							</summary>
							<ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
								{categories
									.filter((c) => c !== "other")
									.map((c) => (
										<li className="capitalize" key={c}>
											{c} ·{" "}
											{data.checklist.includes(c) ? "Available" : "Missing"}
										</li>
									))}
							</ul>
						</details>
					)}
				</>
			)}
			{query.isPending ? (
				<p role="status">Loading documents…</p>
			) : query.isError ? (
				<p role="alert">
					{limitText(query.error) ??
						"Documents unavailable. Refresh to try again."}
				</p>
			) : (
				data && (
					<>
						<div className="flex flex-wrap items-center justify-between gap-2 text-sm">
							<p>
								{data.total} {data.total === 1 ? "record" : "records"}
							</p>
							{canExport && data.rows.length > 0 && (
								<button
									className={button}
									type="button"
									onClick={downloadIndex}
								>
									Export page index
								</button>
							)}
						</div>
						<ul className="space-y-3">
							{data.rows.map((row) => (
								<li key={row.versionId} className={card}>
									<div className="flex flex-wrap items-center justify-between gap-3">
										<div className="min-w-0">
											<h2 className="text-base font-semibold">{row.name}</h2>
											<p className="text-muted-foreground">
												<span className="capitalize">{row.category}</span>
												{row.folder && ` · ${row.folder}`} · Version{" "}
												{row.version} · {Math.ceil(row.byteCount / 1024)} KB ·{" "}
												{date(row.createdAt)}
											</p>
											<p>
												{row.effectiveOn && `Effective ${row.effectiveOn} `}
												{row.expiresOn && `Expires ${row.expiresOn} `}
												{row.remindOn &&
													`Reminder ${row.reminderDue ? "due · " : ""}${row.remindOn}`}
											</p>
											{row.managed && (
												<>
													<p>{reach(row)}</p>
													<p className="text-muted-foreground">
														{row.held
															? "From before offices kept documents. Ask an administrator to move it to an office."
															: `Kept by ${row.keeper ?? sharedKeeper.toLowerCase()}`}
														{row.author && ` · Added by ${row.author}`}
													</p>
												</>
											)}
										</div>
										<div className="flex flex-wrap gap-2">
											{!documentId && (
												<button
													type="button"
													className={button}
													aria-label={`Versions of ${row.name}`}
													onClick={() =>
														setFilter({ page: 0, documentId: row.documentId })
													}
												>
													<IconHistory size={16} aria-hidden />
													Versions
												</button>
											)}
											<button
												type="button"
												className={button}
												onClick={() => setPreview(row)}
											>
												Preview
											</button>
											<a
												className={button}
												href={url(row)}
												download
												aria-label={`Download ${row.name}, version ${row.version}`}
											>
												<IconDownload size={16} aria-hidden />
												Download
											</a>
										</div>
									</div>
									<Publication row={row} options={options} />
								</li>
							))}
						</ul>
						{(page > 0 || data.hasMore) && (
							<div className="flex items-center justify-end gap-3 text-sm">
								<button
									className={button}
									disabled={page === 0}
									type="button"
									onClick={() =>
										setFilter({
											...filter,
											page: page - 1,
											cursor: cursors[page - 1],
										})
									}
								>
									Previous
								</button>
								<span>Page {page + 1}</span>
								<button
									className={button}
									disabled={!data.hasMore}
									type="button"
									onClick={() => {
										const cursor = data.nextCursor ?? undefined;
										setCursors([...cursors.slice(0, page + 1), cursor]);
										setFilter({ ...filter, page: page + 1, cursor });
									}}
								>
									Next
								</button>
							</div>
						)}
					</>
				)
			)}
			{preview && <Preview row={preview} close={() => setPreview(undefined)} />}
		</section>
	);
}
