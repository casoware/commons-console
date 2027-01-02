import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { type Column, Listing } from "#/components/listing";
import { useOpenRecord } from "#/features/references/record";
import { parseAmount } from "../accounting/journal";
import { Destination } from "../forms/destination";
import { FieldEditor } from "../forms/editor";
import { FeeEditor, FeeText } from "../forms/fee-editor";
import { templateFields, templates } from "../forms/templates";
import {
	type Audience,
	audiences,
	content,
	type Edit,
	type Field,
	type Section,
	sections,
} from "./input";
import { Body, button, field, heading, panel, primary } from "./published";
import { readWorkspace, updateWorkspace } from "./site.functions";

type RecordVersion = Awaited<ReturnType<typeof readWorkspace>>[number];
function local(value: Date | null | undefined) {
	if (!value) return "";
	const date = new Date(value);
	return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
		.toISOString()
		.slice(0, 16);
}
function status(row: RecordVersion) {
	if (row.withdrawnAt) return "Withdrawn";
	if (row.current) return "Published";
	if (row.publishedAt)
		return row.startsAt && new Date(row.startsAt) > new Date()
			? "Scheduled"
			: "Past";
	return row.reviewedAt ? "Reviewed" : "Draft";
}

const rowId = (row: RecordVersion) => row.id;
const family = (row: RecordVersion) => row.familyId;
const revision = (row: RecordVersion) => row.revision;
const columns: Column<RecordVersion>[] = [
	{ title: "Title", value: (r) => r.title, opens: true },
	{ title: "Section", value: (r) => sections[r.section], wide: true },
	{ title: "Audience", value: (r) => audiences[r.audience], wide: true },
	{ title: "State", value: status },
	{ title: "Version", value: (r) => r.revision, amount: true, wide: true },
	{ title: "Author", value: (r) => r.author, wide: true },
];
export function Workspace({
	forms,
	scope,
	version,
}: {
	forms: boolean;
	scope: string;
	// The one that the address names. Otherwise the latest.
	version?: number;
}) {
	const named = useOpenRecord()?.id;
	const client = useQueryClient();
	const [templateKey, setTemplateKey] = useState("");
	const [editing, setEditing] = useState<RecordVersion | "new">();
	const [busy, setBusy] = useState(false);
	const query = useQuery({
		queryKey: ["workspace", forms, scope],
		queryFn: () => readWorkspace({ data: forms }),
		gcTime: 0,
		retry: false,
	});
	async function change(data: Edit) {
		setBusy(true);
		try {
			const id = await updateWorkspace({ data: { forms, change: data } });
			if (!id) throw new Error();
			toast.success(
				data.action === "save" ? "Draft saved" : "Revision updated",
			);
			setEditing(undefined);
			await client.invalidateQueries({ queryKey: ["workspace"] });
			await client.invalidateQueries({ queryKey: ["available-forms"] });
		} catch {
			toast.error(
				"Revision unavailable. Check your rights and reload the latest version.",
			);
		} finally {
			setBusy(false);
		}
	}
	// The home page has an editor of its own. Its earlier entries stay on record.
	const rows = query.data?.filter((row) => row.section !== "home");
	if (query.isError) return <p role="alert">Editor unavailable.</p>;
	if (!rows) return <p role="status">Loading revisions…</p>;
	const versions = rows
		.filter((row) => row.familyId === named)
		.sort((a, b) => b.revision - a.revision);
	const opened = version
		? versions.find((row) => row.revision === version)
		: versions[0];
	if (editing)
		return (
			<Editor
				forms={forms}
				templateKey={editing === "new" ? templateKey : (editing.template ?? "")}
				previous={editing === "new" ? undefined : editing}
				submit={change}
				cancel={() => setEditing(undefined)}
				busy={busy}
			/>
		);
	return (
		<section className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
			<div className="flex flex-wrap items-center gap-3">
				<button
					className={primary}
					type="button"
					onClick={() => {
						setTemplateKey("");
						setEditing("new");
					}}
				>
					{forms ? "New form" : "New post"}
				</button>
			</div>
			{forms && (
				<details className="space-y-2 text-sm">
					<summary className="cursor-pointer font-medium">
						Start from a template
					</summary>
					<div className="grid gap-2 sm:grid-cols-2">
						{templates.map((t) => (
							<button
								key={t.key}
								className={button}
								type="button"
								onClick={() => {
									setTemplateKey(t.key);
									setEditing("new");
								}}
							>
								{t.title}
							</button>
						))}
					</div>
				</details>
			)}
			<Listing
				label={forms ? "Forms" : "Posts"}
				rows={rows}
				columns={columns}
				id={rowId}
				record={family}
				version={revision}
				open={opened?.id}
				empty={forms ? "No forms yet." : "No posts yet."}
				detail={(row) => {
					const latest = !rows.some(
						(r) => r.familyId === row.familyId && r.revision > row.revision,
					);
					return (
						<article key={row.id} className={panel}>
							<div className="flex flex-wrap justify-between gap-2 font-medium">
								<span>
									{sections[row.section]} · {audiences[row.audience]}
								</span>
								<span>
									{status(row)} · Version {row.revision}
								</span>
							</div>
							<h4 className="text-lg font-semibold">{row.title}</h4>
							<p>
								Author · {row.author}
								{row.startsAt &&
									` · Opens ${row.startsAt.toLocaleString("en-US")}`}
								{row.endsAt &&
									` · Closes ${row.endsAt.toLocaleString("en-US")}`}
							</p>
							<details>
								<summary className="cursor-pointer font-medium">
									Preview and review
								</summary>
								<div className="my-3 space-y-2 rounded-lg border p-3">
									<Body text={row.body} />
									<FeeText {...row} />
									{row.email && <p>{row.email}</p>}
									{row.fields.map((f) => (
										<div key={f.id}>
											<strong>{f.label}</strong> · {f.type}
											{f.required && " · Required"}
											{f.choices.length > 0 && <p>{f.choices.join(" · ")}</p>}
											{f.when && (
												<p>
													When{" "}
													{
														row.fields.find((x) => x.id === f.when?.field)
															?.label
													}{" "}
													equals {f.when.equals}
												</p>
											)}
										</div>
									))}
								</div>
								{!row.reviewedAt && !row.withdrawnAt && (
									<button
										type="button"
										disabled={busy}
										className={button}
										onClick={() => change({ action: "review", id: row.id })}
									>
										Mark reviewed
									</button>
								)}
							</details>
							<div className="flex flex-wrap gap-2">
								{latest && (
									<button
										className={button}
										disabled={busy}
										type="button"
										onClick={() => setEditing(row)}
									>
										Edit as new draft
									</button>
								)}
								{row.reviewedAt && !row.publishedAt && !row.withdrawnAt && (
									<button
										className={primary}
										disabled={busy}
										type="button"
										onClick={() => change({ action: "publish", id: row.id })}
									>
										Publish version {row.revision}
									</button>
								)}
								{!row.withdrawnAt && (
									<button
										className={button}
										disabled={busy}
										type="button"
										onClick={() => change({ action: "withdraw", id: row.id })}
									>
										Withdraw
									</button>
								)}
							</div>
						</article>
					);
				}}
			/>
		</section>
	);
}
function Editor({
	templateKey,
	forms,
	previous,
	submit,
	cancel,
	busy,
}: {
	forms: boolean;
	previous?: RecordVersion;
	templateKey: string;
	submit: (change: Edit) => Promise<void>;
	cancel: () => void;
	busy: boolean;
}) {
	const [section, setSection] = useState<Section>(
		previous?.section ?? (forms ? "form" : "news"),
	);
	const template = templates.find((t) => t.key === templateKey);
	const [text, setText] = useState(
		previous?.body ?? template?.instructions ?? "",
	);
	const [fields, setFields] = useState<Field[]>(
		() => previous?.fields ?? (template ? templateFields(template) : []),
	);
	const [error, setError] = useState("");
	return (
		<form
			className={panel}
			onSubmit={(e) => {
				e.preventDefault();
				const form = new FormData(e.currentTarget);
				const value = (key: string) => String(form.get(key) ?? "");
				const time = (key: string) =>
					value(key) ? new Date(value(key)).toISOString() : "";
				const input = content.safeParse({
					fee:
						forms && value("charge")
							? {
									rate: parseAmount(value("rate")),
									units: value("units") || null,
									due: value("due"),
									payer: value("payer"),
									unlock: value("unlock"),
								}
							: null,
					section,
					fields,
					title: value("title"),
					route: value("route"),
					notify: form.getAll("notify").map(String),
					template: templateKey || undefined,
					body: text,
					email: value("email"),
					audience: (value("audience") || "public") as Audience,
					startsAt: time("startsAt"),
					endsAt: time("endsAt"),
				});
				if (!input.success) {
					setError(
						input.error.issues[0].code === "custom" &&
							input.error.issues[0].path.length === 0
							? input.error.issues[0].message
							: "Check the title, wording, choices and field conditions.",
					);
					return;
				}
				setError("");
				void submit({
					action: "save",
					previous: previous?.id,
					content: input.data,
				});
			}}
		>
			<h2 className={heading}>
				{previous ? "New revision" : forms ? "New form" : "New post"}
			</h2>
			<fieldset disabled={busy} className="grid min-w-0 gap-3">
				{forms ? (
					<label>
						Audience
						<select
							className={field}
							name="audience"
							defaultValue={previous?.audience ?? "signed"}
						>
							{Object.entries(audiences).map(([key, label]) => (
								<option key={key} value={key}>
									{label}
								</option>
							))}
						</select>
					</label>
				) : (
					<label>
						Section
						<select
							className={field}
							disabled={!!previous}
							value={section}
							onChange={(e) => setSection(e.target.value as Section)}
						>
							{Object.entries(sections)
								.filter(([key]) => key !== "form" && key !== "home")
								.map(([key, label]) => (
									<option key={key} value={key}>
										{label}
									</option>
								))}
						</select>
					</label>
				)}
				<label>
					{section === "faq" ? "Question" : "Title"}
					<input
						name="title"
						className={field}
						required
						maxLength={160}
						defaultValue={previous?.title ?? template?.title}
					/>
				</label>
				<label>
					{forms ? "Instructions" : section === "faq" ? "Answer" : "Content"}
					<textarea
						className={field}
						rows={5}
						required={!forms}
						maxLength={12000}
						value={text}
						onChange={(e) => setText(e.target.value)}
					/>
				</label>
				<details>
					<summary className="cursor-pointer">Preview formatted text</summary>
					<Body text={text} />
				</details>
				{section === "contact" && (
					<label>
						Public board email
						<input
							name="email"
							type="email"
							className={field}
							defaultValue={previous?.email}
						/>
					</label>
				)}
				<div className="grid min-w-0 gap-3 sm:grid-cols-2">
					<label>
						Opens · local time
						<input
							className={field}
							type="datetime-local"
							name="startsAt"
							defaultValue={local(previous?.startsAt)}
						/>
					</label>
					<label>
						Closes · local time
						<input
							className={field}
							type="datetime-local"
							required={section === "urgent"}
							name="endsAt"
							defaultValue={local(previous?.endsAt)}
						/>
					</label>
				</div>
				{forms && (
					<Destination
						selected={previous?.route}
						notify={previous?.notify ?? []}
					/>
				)}
				{templateKey === "survey" && (
					<p>
						Advisory survey only. Responses are identified submissions, never
						election ballots.
					</p>
				)}
				{forms && (
					<FeeEditor
						fields={fields}
						closing={templateKey === "closing"}
						fee={previous?.fee}
					/>
				)}
				{forms && <FieldEditor items={fields} set={setFields} />}
			</fieldset>
			{error && <p role="alert">{error}</p>}
			<div className="flex gap-2">
				<button className={primary} disabled={busy} type="submit">
					Save draft
				</button>
				<button
					type="button"
					disabled={busy}
					className={button}
					onClick={cancel}
				>
					Cancel
				</button>
			</div>
		</form>
	);
}
