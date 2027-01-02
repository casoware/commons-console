import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { DialogButton, DialogForm, SaidContext } from "#/components/dialog";
import { PageHeader, Section, Toolbar } from "#/components/section";
import { button, input, primary } from "#/features/accounting/style";
import { card, text } from "#/features/migration/fields";
import {
	ArchiveSearch,
	Batches,
	Opening,
	Unowned,
} from "#/features/migration/history";
import {
	type Edit,
	edit,
	maxColumns,
	maxRows,
	type Use,
	uses,
} from "#/features/migration/input";
import {
	editPreview,
	loadArchive,
	migrationData,
	runHistory,
} from "#/features/migration/migration.functions";
import { PublicForm } from "#/features/migration/public-form";
import { type PublicUse, publicUses } from "#/features/migration/public-model";
import {
	AccountsForm,
	FeesForm,
	RecordsForm,
} from "#/features/migration/records-form";
import { type Act, RosterBatch } from "#/features/migration/rehearsal";
import { RosterForm } from "#/features/migration/roster-form";
import { RosterReview } from "#/features/migration/roster-review";
import { addressOf } from "#/features/references/kinds";
import { fileOf, nameOf } from "#/features/references/names";
import { idIf, pageIn, useOpenRecord } from "#/features/references/record";
import { RecordItem, Reference } from "#/features/references/reference";

const views = ["files", "history", "records"] as const;
export const Route = createFileRoute("/app/migration")({
	staticData: { section: true },
	validateSearch: z.object({
		view: z.enum(views).optional().catch(undefined),
	}),
	component: Migration,
	gcTime: 0,
	preload: false,
});
const formatOf = (name: string) =>
	/\.(csv|tsv|txt)$/i.test(name)
		? "csv"
		: /\.xlsx$/i.test(name)
			? "xlsx"
			: "reference";

function Migration() {
	const { user, access } = Route.useRouteContext();
	const record = useOpenRecord();
	const view = pageIn(views, Route.useSearch().view, record) ?? "files";
	const navigate = useNavigate();
	// The file stays chosen during a look at another page.
	const [source, setSource] = useState<string>();
	const [preview, setPreview] = useState<string>();
	const [use, setUse] = useState<Use>();
	const named = idIf(record, "SRC");
	if (named && named !== source) {
		setSource(named);
		setPreview(undefined);
		setUse(undefined);
	}
	// A link to an imported record finds it by its reference.
	const kept = record?.kind === "ARC" ? record.reference : "";
	const [asked, search] = useState<string>();
	const term = asked ?? kept;
	const [notice, setNotice] = useState("");
	const [busy, setBusy] = useState(false);
	const query = useQuery({
		queryKey: ["migration", user.id, access.officeId, source, preview],
		queryFn: () => migrationData({ data: { source, preview } }),
		placeholderData: (previous) => previous,
		gcTime: 0,
		retry: false,
	});
	const archive = useQuery({
		queryKey: ["archive", user.id, access.officeId, term],
		queryFn: () => loadArchive({ data: term }),
		placeholderData: (previous) => previous,
		gcTime: 0,
		retry: false,
	});
	const { data } = query;
	const open = (id?: string) => {
		setSource(id);
		setPreview(undefined);
		setUse(undefined);
		setNotice("");
		void navigate(addressOf(nameOf(id) ?? "") ?? { to: "/app/migration" });
	};
	async function upload(d: FormData) {
		const files = d
			.getAll("source")
			.filter((f): f is File => f instanceof File && !!f.name);
		const label = text(d, "label");
		const supporting = d.has("supporting");
		if (!files.length) return false;
		setBusy(true);
		setNotice("");
		const failed: string[] = [];
		const tables: string[] = [];
		for (const file of files)
			try {
				const kind = supporting ? "reference" : formatOf(file.name);
				const result = await fetch("/api/migration-source", {
					method: "POST",
					body: file,
					headers: {
						"X-File-Name": encodeURIComponent(file.name),
						"X-Label": encodeURIComponent(label),
						"X-Kind": kind,
					},
				});
				if (!result.ok) {
					const { error } = await result.json().catch(() => ({}));
					failed.push(
						`${file.name}. ${error ?? "Check your access, and the format and size of the file."}`,
					);
					continue;
				}
				const { id } = await result.json();
				if (kind !== "reference") tables.push(id);
			} catch {
				failed.push(`${file.name}. No answer from the server.`);
			}
		if (tables.length === 1) open(tables[0]);
		const added = files.length - failed.length;
		setNotice(
			[
				added && `Added ${added} ${added === 1 ? "file" : "files"}.`,
				failed.length && `Not added: ${failed.join(" ")}`,
			]
				.filter(Boolean)
				.join(" "),
		);
		await query.refetch();
		setBusy(false);
		return !failed.length;
	}
	const save = async (value: Edit) => {
		const parsed = edit.safeParse(value);
		if (!parsed.success)
			return setNotice("Check the required fields and their length.");
		setBusy(true);
		try {
			const result = await editPreview({ data: parsed.data });
			if (result.id) setPreview(result.id);
			setNotice(
				result.error ??
					{
						map: "Mapping saved. Review the rows below.",
						decide: "Decision saved.",
						confirm: "Rows confirmed. Rehearse the batch next.",
						reopen: "Rows are open for review again.",
					}[value.kind],
			);
			await query.refetch();
		} catch {
			setNotice("Could not save. Refresh the page before you try again.");
		} finally {
			setBusy(false);
		}
	};
	const act: Act = async (action) => {
		setBusy(true);
		setNotice("");
		try {
			const { result, error } = await runHistory({ data: action });
			if (error) {
				setNotice(error);
				return null;
			}
			if (action.kind !== "rehearse") {
				setNotice(
					{
						apply: "Batch applied.",
						undo: "Batch undone.",
						declare: "Opening declared complete.",
						resolve: "Request resolved.",
					}[action.kind],
				);
				await Promise.all([query.refetch(), archive.refetch()]);
			}
			return result;
		} catch {
			setNotice(
				"No answer from the server. Try the same step again: a batch is applied only once.",
			);
			return null;
		} finally {
			setBusy(false);
		}
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: the message is about the part that was open
	useEffect(() => setNotice(""), [view]);
	if (query.isError || archive.isError || !data || !archive.data)
		return (
			<Section at={view}>
				{query.isError || archive.isError ? (
					<p role="alert">Migration unavailable.</p>
				) : (
					<p role="status">Loading sources…</p>
				)}
			</Section>
		);
	const current = data.list.find((x) => x.id === source);
	const plan = data.plans.find((p) => p.id === preview);
	const tables = data.list.filter((s) => s.kind !== "reference");
	const supporting = data.list.filter((s) => s.kind === "reference");
	const { runs, basis } = archive.data;
	const ready = current && data.sheets.length > 0 && !query.isPlaceholderData;
	return (
		<Section
			at={view}
			counts={{ files: data.list.length, history: runs.length }}
			countLabel={view === "files" ? "files" : "batches"}
		>
			<SaidContext value={notice}>
				<section className="grid min-w-0 gap-4 text-sm">
					<PageHeader>
						{view === "files" && (
							<DialogButton label="Add files" className={primary}>
								<DialogForm label="Add files" save={upload}>
									<label>
										Where these files come from
										<input
											className={input}
											name="label"
											maxLength={200}
											required
										/>
									</label>
									<label>
										Files
										<input
											className={input}
											required
											multiple
											name="source"
											type="file"
										/>
									</label>
									<label>
										<input type="checkbox" name="supporting" /> Keep these as
										supporting files only
									</label>
									<p className="text-xs text-muted-foreground">
										Add statements and other supporting files together with the
										export that names them. CSV and XLSX: up to 4 MiB,{" "}
										{maxRows.toLocaleString("en-US")} rows and {maxColumns}{" "}
										columns. Columns you choose no field for are ignored.
										Supporting files: up to 16 MiB.
									</p>
								</DialogForm>
							</DialogButton>
						)}
					</PageHeader>
					{notice && (
						<p
							role="status"
							className="sticky top-(--below-bar) z-10 border-l-4 border-primary bg-background px-3 py-1.5"
						>
							{notice}
						</p>
					)}
					<fieldset className="grid min-w-0 gap-4" disabled={busy}>
						{/* Stays, so that a mapping in progress survives a look elsewhere. */}
						<div className="grid min-w-0 gap-4" hidden={view !== "files"}>
							{tables.length > 0 ? (
								<Toolbar label="Files">
									<label className="min-w-0 max-w-full">
										File to import{" "}
										<select
											className="field max-w-full"
											value={source ?? ""}
											onChange={(e) => open(e.target.value || undefined)}
										>
											<option value="">Choose a file</option>
											{tables.map((s) => (
												<option value={s.id} key={s.id}>
													{s.name} · {s.label}
												</option>
											))}
										</select>
									</label>
								</Toolbar>
							) : (
								<p>No file to import yet.</p>
							)}
							{ready && (
								<article className={card}>
									<h2 className="text-lg font-semibold">{current.name}</h2>
									<Reference id={current.id} />
									<a
										className="justify-self-start text-primary underline"
										href={fileOf("migration-source", current.id)}
										download
									>
										Download original
									</a>
									{[
										{ title: "From an earlier system", ours: false },
										{ title: "From a public office", ours: true },
									].map(({ title, ours }) => (
										<fieldset
											key={title}
											className="flex min-w-0 flex-wrap gap-2"
										>
											<legend className="mb-1">{title}</legend>
											{(Object.keys(uses) as Use[])
												.filter(
													(value) => Object.hasOwn(publicUses, value) === ours,
												)
												.map((value) => (
													<button
														key={value}
														type="button"
														aria-pressed={use === value}
														className={use === value ? primary : button}
														onClick={() => {
															setUse(value);
															setPreview(undefined);
														}}
													>
														{uses[value]}
													</button>
												))}
										</fieldset>
									))}
									{use === "records" && (
										<RecordsForm
											key={current.id}
											id={current.id}
											data={data}
											basis={basis}
											prior={
												runs.find(
													(r) =>
														r.undoneAt &&
														r.sourceId === current.id &&
														r.options.plan.type === "records",
												)?.options
											}
											act={act}
										/>
									)}
									{use === "fees" && (
										<FeesForm
											key={current.id}
											id={current.id}
											sheets={data.sheets}
											act={act}
										/>
									)}
									{use === "accounts" && (
										<AccountsForm
											key={current.id}
											id={current.id}
											sheets={data.sheets}
											act={act}
										/>
									)}
									{use && Object.hasOwn(publicUses, use) && (
										<PublicForm
											key={`${current.id}-${use}`}
											id={current.id}
											use={use as PublicUse}
											data={data}
											act={act}
											refresh={() => query.refetch()}
										/>
									)}
									{use === "roster" && (
										<>
											{data.plans.length > 0 && (
												<label>
													Saved mappings
													<select
														className={input}
														value={preview ?? ""}
														onChange={(e) =>
															setPreview(e.target.value || undefined)
														}
													>
														<option value="">New mapping</option>
														{data.plans.map((p) => (
															<option key={p.id} value={p.id}>
																{[
																	new Date(p.createdAt).toLocaleString(
																		"en-US",
																		{
																			dateStyle: "medium",
																			timeStyle: "short",
																		},
																	),
																	data.sheets.length > 1 &&
																		data.sheets[p.layout.sheet]?.name,
																	`Rows ${p.layout.header + 2}–${p.layout.end}`,
																	p.applied
																		? "Applied"
																		: p.confirmedAt && "Confirmed",
																]
																	.filter(Boolean)
																	.join(" · ")}
															</option>
														))}
													</select>
												</label>
											)}
											<div hidden={!!preview}>
												<RosterForm
													key={current.id}
													id={current.id}
													sheets={data.sheets}
													save={save}
												/>
											</div>
											{plan && data.review && (
												<>
													<RosterReview
														key={plan.id}
														plan={plan}
														review={data.review}
														save={save}
													/>
													{plan.confirmedAt &&
														!plan.applied &&
														!data.review.changed && (
															<RosterBatch
																key={`${plan.id}-${plan.revision}`}
																sourceId={current.id}
																previewId={plan.id}
																act={act}
															/>
														)}
												</>
											)}
										</>
									)}
								</article>
							)}
							{supporting.length > 0 && (
								<details
									className="mt-3"
									open={current?.kind === "reference" || undefined}
								>
									<summary className="cursor-pointer">
										Supporting files · {supporting.length}
									</summary>
									<ul className="mt-2">
										{supporting.map((s) => (
											<RecordItem key={s.id} id={s.id}>
												<a
													className="underline"
													href={fileOf("migration-source", s.id)}
													download
												>
													{s.name}
												</a>{" "}
												· {s.label} · <Reference id={s.id} />
											</RecordItem>
										))}
									</ul>
								</details>
							)}
						</div>
						{view === "history" && (
							<>
								<Unowned homes={data.unowned} />
								<Opening archive={archive.data} act={act} />
								<Batches archive={archive.data} sources={data.list} act={act} />
							</>
						)}
						{view === "records" && (
							<ArchiveSearch archive={archive.data} search={search} act={act} />
						)}
					</fieldset>
				</section>
			</SaidContext>
		</Section>
	);
}
