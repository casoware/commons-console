import {
	IconArrowLeft,
	IconDownload,
	IconFile,
	IconHistory,
	IconUpload,
} from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { listDocuments } from "#/features/documents/documents.functions";

export const Route = createFileRoute("/app/documents")({
	component: DocumentsPage,
});

const date = new Intl.DateTimeFormat("en-US", {
	dateStyle: "medium",
	timeStyle: "short",
});
const button =
	"inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50";

function DocumentsPage() {
	const { user } = Route.useRouteContext();
	const client = useQueryClient();
	const [documentId, setDocumentId] = useState<string>();
	const [page, setPage] = useState(0);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const query = useQuery({
		queryKey: ["documents", user.id, documentId, page],
		queryFn: () => listDocuments({ data: { documentId, page } }),
		retry: false,
		gcTime: 0,
	});
	const rows = query.data?.rows;
	const writable = !documentId || rows?.[0]?.canAppend;
	function show(id?: string) {
		setDocumentId(id);
		setPage(0);
		setMessage("");
	}
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = event.currentTarget;
		const file = new FormData(form).get("document");
		if (!(file instanceof File) || !file.size || file.size > 16 * 1024 * 1024) {
			setMessage("Choose a nonempty file up to 16 MB.");
			return;
		}
		setBusy(true);
		setMessage("");
		try {
			const response = await fetch("/api/documents", {
				method: "POST",
				body: file,
				headers: {
					"X-File-Name": encodeURIComponent(file.name),
					...(documentId ? { "X-Document-Id": documentId } : {}),
				},
			});
			if (!response.ok) {
				setMessage(
					response.status === 413
						? "Choose a file up to 16 MB."
						: response.status === 400
							? "Check the filename and file size."
							: "Upload failed. Check your access and try again.",
				);
				return;
			}
			form.reset();
			setPage(0);
			setMessage(documentId ? "Version saved." : "Document uploaded.");
			await client.invalidateQueries({ queryKey: ["documents", user.id] });
		} catch {
			setMessage(
				"Could not confirm the upload. Refresh the list before trying again.",
			);
		} finally {
			setBusy(false);
		}
	}
	return (
		<section className="space-y-5">
			{documentId && (
				<button
					type="button"
					className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
					disabled={busy}
					onClick={() => show()}
				>
					<IconArrowLeft size={16} aria-hidden />
					All documents
				</button>
			)}
			<h1 className="text-3xl font-semibold tracking-tight">
				{documentId ? "Version history" : "Documents"}
			</h1>
			{writable && (
				<form
					onSubmit={submit}
					key={documentId ?? "new"}
					className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4"
				>
					<label className="min-w-0 flex-1 space-y-2 text-sm font-medium">
						{documentId ? "Add a new version" : "New private document"}{" "}
						<span className="font-normal text-muted-foreground">
							· 16 MB max
						</span>
						<input
							type="file"
							required
							disabled={busy}
							name="document"
							className="block w-full min-w-48 truncate rounded-lg border bg-background p-2 text-sm file:mr-3 file:font-semibold"
						/>
					</label>
					<button
						disabled={busy}
						className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
						type="submit"
					>
						<IconUpload size={17} aria-hidden />
						{busy ? "Uploading…" : documentId ? "Save version" : "Upload"}
					</button>
				</form>
			)}
			<output className="block text-sm empty:hidden" aria-live="polite">
				{message}
			</output>
			{query.isPending ? (
				<p role="status">Loading documents…</p>
			) : query.isError ? (
				<div role="alert">
					Could not load documents.{" "}
					<button
						type="button"
						className="underline"
						onClick={() => query.refetch()}
					>
						Try again
					</button>
				</div>
			) : !rows?.length ? (
				<p className="rounded-xl border border-dashed p-6 text-center text-muted-foreground">
					{documentId ? "Document unavailable." : "No documents yet."}
				</p>
			) : (
				<ul className="divide-y rounded-xl border bg-card">
					{rows.map((row) => (
						<li
							className="flex flex-wrap items-center justify-between gap-3 p-4"
							key={row.versionId}
						>
							<div className="flex min-w-0 items-center gap-3">
								<IconFile
									className="shrink-0 text-muted-foreground"
									aria-hidden
									size={23}
								/>
								<div className="min-w-0">
									<h2 className="break-all font-medium">{row.name}</h2>
									<p className="text-sm tabular-nums text-muted-foreground">
										Version {row.version} ·{" "}
										{Math.ceil(row.byteCount / 1024).toLocaleString("en-US")} KB
										·{" "}
										<time dateTime={row.createdAt}>
											{date.format(new Date(row.createdAt))}
										</time>
									</p>
								</div>
							</div>
							<div className="flex flex-wrap gap-2">
								{!documentId && (
									<button
										type="button"
										className={button}
										disabled={busy}
										onClick={() => show(row.documentId)}
										aria-label={`Versions of ${row.name}`}
									>
										<IconHistory size={17} aria-hidden />
										Versions
									</button>
								)}
								<a
									className={button}
									href={`/api/documents?version=${row.versionId}`}
									download
									aria-label={`Download ${row.name}, version ${row.version}`}
								>
									<IconDownload size={17} aria-hidden />
									Download
								</a>
							</div>
						</li>
					))}
				</ul>
			)}
			{(page > 0 || query.data?.hasMore) && (
				<div className="flex items-center justify-end gap-3 text-sm">
					<button
						className={button}
						type="button"
						disabled={busy || page === 0}
						onClick={() => setPage(page - 1)}
					>
						Previous
					</button>
					<span>Page {page + 1}</span>
					<button
						className={button}
						type="button"
						disabled={busy || !query.data?.hasMore}
						onClick={() => setPage(page + 1)}
					>
						Next
					</button>
				</div>
			)}
		</section>
	);
}
