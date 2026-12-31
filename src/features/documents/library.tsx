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
import {
	changeRelease,
	exportDocuments,
	listDocuments,
	listPublicDocuments,
} from "./documents.functions";
import {
	audiences,
	categories,
	details,
	type LibraryInput,
	type releaseInput,
} from "./input";

const Pdf = lazy(() => import("./pdf"));
const button =
	"inline-flex items-center justify-center gap-1.5 rounded-lg border bg-card px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50";
const primary =
	"inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-50";
const field =
	"block w-full min-w-0 rounded-lg border bg-background p-2 text-sm text-foreground";
const card = "space-y-3 rounded-xl border bg-card p-4 text-sm";
const date = (value: Date | string) =>
	new Date(value).toLocaleDateString("en-US");
type Row = Awaited<ReturnType<typeof listDocuments>>["rows"][number];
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

function Publication({ row }: { row: Row }) {
	const client = useQueryClient();
	const [busy, setBusy] = useState(false);
	const [audience, setAudience] =
		useState<(typeof audiences)[number]>("individual");
	async function change(data: z.infer<typeof releaseInput>) {
		setBusy(true);
		try {
			if (!(await changeRelease({ data }))) throw new Error();
			await client.invalidateQueries({ queryKey: ["documents"] });
			toast.success("Publication history updated.");
		} catch {
			toast.error(
				"Change unavailable. Check your access, audience and release status.",
			);
		} finally {
			setBusy(false);
		}
	}
	return (
		<div className="space-y-2">
			{row.history.map((r) => (
				<div
					key={r.id}
					className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2"
				>
					<div>
						<strong className="capitalize">{r.audience}</strong> {r.recipient} ·{" "}
						{r.withdrawnAt
							? `Withdrawn ${date(r.withdrawnAt)}`
							: r.publishedAt
								? `Published ${date(r.publishedAt)}`
								: "Awaiting publication"}
						{r.approver && (
							<p className="text-muted-foreground">
								Approved by {r.approver} · {date(r.approvedAt)}
							</p>
						)}
					</div>
					{row.canPublish && !r.withdrawnAt && (
						<div className="flex flex-wrap items-center gap-2">
							{!r.publishedAt && (
								<button
									type="button"
									className={primary}
									disabled={busy}
									onClick={() =>
										change({
											action: "publish",
											versionId: row.versionId,
											releaseId: r.id,
										})
									}
								>
									Publish to {r.audience}
								</button>
							)}
							<button
								type="button"
								className={button}
								disabled={busy}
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
							change({
								action: "approve",
								versionId: row.versionId,
								audience,
								email,
							});
						}}
					>
						<label>
							Audience
							<select
								name="audience"
								className={field}
								value={audience}
								onChange={(e) => setAudience(e.target.value as typeof audience)}
							>
								{audiences.map((a) => (
									<option key={a} value={a}>
										{a}
									</option>
								))}
							</select>
						</label>
						{audience === "individual" && (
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

function Upload({
	documentId,
	after,
}: {
	documentId?: string;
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
						...(documentId ? { "X-Document-Id": documentId } : {}),
					},
				});
				if (!response.ok) throw new Error();
				saved++;
			}
			form.reset();
			setMessage(
				documentId ? "Version saved." : `${saved} uploaded privately.`,
			);
		} catch {
			setMessage(
				`${saved} of ${files.length} confirmed. Refresh before retrying the remaining files.`,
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
			{ready && userId && (!documentId || data?.rows[0]?.canAppend) && (
				<Upload
					documentId={documentId}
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
				<p role="alert">Documents unavailable. Refresh to try again.</p>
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
											{row.canAppend && !row.history.length && (
												<p>Private draft</p>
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
									<Publication row={row} />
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
