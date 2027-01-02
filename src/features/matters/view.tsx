import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useRouteContext } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useState } from "react";
import { Actions, DialogButton, useClose } from "#/components/dialog";
import { fileOf } from "#/features/references/names";
import {
	RecordLink,
	Reference,
	RowLink,
} from "#/features/references/reference";
import { button, input, primary } from "../accounting/style";
import { Correspondence } from "../correspondence/panel";
import { EvidenceField } from "../documents/evidence-field";
import { HeldNotice } from "../outbound/limited";
import { willHold } from "../outbound/model";
import { heldAmong } from "../outbound/outbound.functions";
import { displayDay } from "../ownership/model";
import { alertTag, card, grid, small, tag, value } from "../ownership/view";
import {
	type Command,
	debts,
	entryKinds,
	type Kind,
	kinds,
	type SubjectKind,
	sensitivities,
	statuses,
	subjectKinds,
} from "./input";
import {
	findSubjects,
	type loadMatter,
	loadMatters,
	saveMatter,
} from "./matters.functions";
export type List = Awaited<ReturnType<typeof loadMatters>>;
export type Matter = Awaited<ReturnType<typeof loadMatter>>;
type Entry = Matter["entries"][number];
export const today = () => new Date().toLocaleDateString("en-CA");

// Sends one change and reads the matters again.
function Save({
	label,
	build,
	children,
	done,
	quiet,
}: {
	label: string;
	build: (data: FormData) => Command;
	children?: ReactNode;
	done?: (id: string) => unknown;
	// A small button, for an action without fields.
	quiet?: boolean;
}) {
	const client = useQueryClient();
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState("");
	const close = useClose();
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = event.currentTarget;
		setBusy(true);
		setNotice("");
		try {
			const { id, error } = await saveMatter({
				data: build(new FormData(form)),
			});
			if (error || !id) return setNotice(error ?? "");
			form.reset();
			done?.(id);
			close();
			await client.invalidateQueries({ queryKey: ["matters"] });
		} catch {
			setNotice("Check the fields and try again.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<form className="grid min-w-0 gap-3" onSubmit={submit}>
			{children}
			{notice && <p role="alert">{notice}</p>}
			<Actions>
				<button
					type="submit"
					disabled={busy}
					className={quiet ? button : primary}
				>
					{label}
				</button>
			</Actions>
		</form>
	);
}
function Details({
	offices,
	matter,
}: {
	offices: List["offices"];
	matter?: Matter;
}) {
	const [readers, setReaders] = useState(matter?.sensitivity ?? "");
	const [kind, setKind] = useState<string>(matter?.kind ?? "");
	return (
		<div className={grid}>
			<label>
				Title
				<input
					name="title"
					required
					maxLength={200}
					defaultValue={matter?.title}
					className={input}
				/>
			</label>
			<label>
				Kind
				<select
					name="kind"
					required
					value={kind}
					onChange={(e) => setKind(e.target.value)}
					className={input}
				>
					<option value="">Choose</option>
					{Object.entries(kinds).map(([id, label]) => (
						<option key={id} value={id}>
							{label}
						</option>
					))}
				</select>
				{debts.includes(kind as Kind) && (
					<span className={small}>
						Opens only for offices that can see the accounts.
					</span>
				)}
			</label>
			<label>
				Who can open it
				<select
					name="sensitivity"
					required
					value={readers}
					onChange={(e) => setReaders(e.target.value as typeof readers)}
					className={input}
				>
					<option value="">Choose</option>
					{Object.entries(sensitivities).map(([id, label]) => (
						<option key={id} value={id}>
							{label}
						</option>
					))}
				</select>
				{readers && (
					<span className={small}>
						{readers === "named"
							? "The people you add and the responsible office."
							: "The responsible office and the people you add can open it too."}
					</span>
				)}
			</label>
			<label>
				Responsible office
				<select
					name="officeId"
					required={readers === "named"}
					defaultValue={matter?.officeId ?? ""}
					className={input}
				>
					<option value="">None</option>
					{offices.map((o) => (
						<option key={o.id} value={o.id}>
							{o.title}
						</option>
					))}
				</select>
			</label>
			<label className="sm:col-span-2">
				Summary
				<textarea
					name="summary"
					maxLength={4000}
					defaultValue={matter?.summary}
					className={input}
				/>
			</label>
		</div>
	);
}
const details = (d: FormData) => ({
	title: value(d, "title"),
	kind: value(d, "kind") as Kind,
	sensitivity: value(d, "sensitivity") as Matter["sensitivity"],
	officeId: value(d, "officeId"),
	summary: value(d, "summary"),
});
export function NewMatter({
	offices,
	about,
	done,
}: {
	offices: List["offices"];
	about?: { kind: SubjectKind; id: string };
	done: (id: string) => void;
}) {
	return (
		<Save
			label="Open matter"
			done={done}
			build={(d) => ({
				action: "open",
				details: details(d),
				subjects: about ? [about] : [],
			})}
		>
			<Details offices={offices} />
		</Save>
	);
}

/** Ends a matter with its outcome. */
export function CloseMatter({
	matter: m,
	done,
}: {
	matter: { id: string; revision: number };
	done?: () => void;
}) {
	return (
		<Save
			label="Close matter"
			done={done}
			build={(d) => ({
				action: "close",
				id: m.id,
				revision: m.revision,
				outcome: value(d, "outcome"),
				note: value(d, "note"),
			})}
		>
			<label>
				Outcome
				<input name="outcome" required maxLength={200} className={input} />
			</label>
			<label>
				Closing note
				<textarea name="note" maxLength={4000} className={input} />
			</label>
		</Save>
	);
}

export function Rows({
	rows,
	current,
}: {
	rows: List["rows"];
	// The one that is open beside the list.
	current?: string;
}) {
	return (
		<ul className="divide-y border-y [overflow-wrap:anywhere]">
			{rows.map((m) => (
				<li
					key={m.id}
					className={`grid gap-1 py-3 ${m.id === current ? "bg-muted px-2" : ""}`}
				>
					<p>
						<RowLink
							id={m.id}
							aria-current={m.id === current ? "true" : undefined}
							className="font-medium underline"
						>
							{m.title}
						</RowLink>{" "}
						{m.due && m.due < today() && (
							<span className={alertTag}>Overdue</span>
						)}{" "}
						{m.questions > 0 && (
							<span className={tag}>
								{m.questions} open{" "}
								{m.questions === 1 ? "question" : "questions"}
							</span>
						)}
					</p>
					<p className={small}>
						{[
							kinds[m.kind],
							statuses[m.status],
							m.office,
							...m.subjects.map((s) => s.label),
						]
							.filter(Boolean)
							.join(" · ")}
					</p>
					{(m.due || m.outcome) && (
						<p>
							{m.status === "closed"
								? `${m.outcome}`
								: `Next due ${displayDay(m.due)}`}
						</p>
					)}
				</li>
			))}
			{!rows.length && <li className="py-3">No matter.</li>}
		</ul>
	);
}
// The matters about one record, on its own page.
export function MattersAbout({
	kind,
	id,
	panel,
	heading,
}: {
	kind: SubjectKind;
	id: string;
	panel: string;
	heading: string;
}) {
	const { user, access } = useRouteContext({ from: "/app" });
	const query = useQuery({
		queryKey: ["matters", user.id + access.officeId, kind, id],
		queryFn: () => loadMatters({ data: { about: { kind, id } } }),
		enabled: access.matters,
		retry: false,
		gcTime: 0,
	});
	if (!query.data || (!query.data.rows.length && !query.data.rights.manage))
		return null;
	return (
		<section className={`${panel} grid min-w-0 gap-3 text-sm`}>
			<h2 className={heading}>Matters</h2>
			{query.data.rows.length > 0 && <Rows rows={query.data.rows} />}
			{query.data.rights.manage && (
				<DialogButton wide label="Open a matter about this record">
					<NewMatter
						offices={query.data.offices}
						about={{ kind, id }}
						done={() => {}}
					/>
				</DialogButton>
			)}
		</section>
	);
}

export function MatterPage({
	matter: m,
	offices,
}: {
	matter: Matter;
	offices: List["offices"];
}) {
	const closed = m.status === "closed";
	const open = m.entries.filter(
		(e) =>
			e.kind === "question" &&
			!m.entries.some((a) => a.kind === "answer" && a.refersTo === e.id),
	);
	return (
		<div className="grid min-w-0 gap-4">
			<section className={card}>
				<div>
					<h1 className="text-2xl font-semibold">{m.title}</h1>
					<p className="text-muted-foreground">
						{[
							kinds[m.kind],
							statuses[m.status],
							m.office,
							sensitivities[m.sensitivity],
						]
							.filter(Boolean)
							.join(" · ")}
					</p>
					<Reference id={m.id} />
				</div>
				{m.summary && <p className="whitespace-pre-line">{m.summary}</p>}
				{closed && (
					<div className="border-l-2 pl-3">
						<p className="font-medium">Outcome: {m.outcome}</p>
						{m.closingNote && (
							<p className="whitespace-pre-line">{m.closingNote}</p>
						)}
						<p className={small}>
							Closed{" "}
							{m.closedAt?.toLocaleDateString("en-US", { dateStyle: "medium" })}
						</p>
					</div>
				)}
				{m.subjects.length > 0 && (
					<ul className="flex flex-wrap gap-2">
						{m.subjects.map((s) => (
							<li key={s.id} className={`${tag} flex items-center gap-2`}>
								<Subject subject={s} />
								{m.manages && (
									<Unlink matter={m.id} id={s.id} label={s.label} />
								)}
							</li>
						))}
					</ul>
				)}
				{m.manages && (
					<div className="flex flex-wrap items-center gap-2">
						<DialogButton label="Link a record">
							<LinkRecord id={m.id} />
						</DialogButton>
						{!closed && (
							<DialogButton wide label="Edit">
								<Save
									label="Save changes"
									build={(d) => ({
										action: "edit",
										id: m.id,
										revision: m.revision,
										details: details(d),
									})}
								>
									<Details offices={offices} matter={m} />
								</Save>
							</DialogButton>
						)}
						{!closed && (
							<Save
								quiet
								label={
									m.status === "open"
										? "Mark as waiting on someone"
										: "Mark as open"
								}
								build={() => ({
									action: "status",
									id: m.id,
									revision: m.revision,
									status: m.status === "open" ? "waiting" : "open",
								})}
							/>
						)}
						{closed ? (
							<Save
								quiet
								label="Open again"
								build={() => ({
									action: "status",
									id: m.id,
									revision: m.revision,
									status: "open",
								})}
							/>
						) : (
							<DialogButton label="Close this matter">
								<CloseMatter matter={m} />
							</DialogButton>
						)}
					</div>
				)}
			</section>
			<Next matter={m} />
			{(open.length > 0 || m.writes) && (
				<section className={card}>
					<h2 className="text-lg font-semibold">Questions for counsel</h2>
					{!open.length && <p>No open question.</p>}
					<ul className="divide-y">
						{open.map((q) => (
							<li key={q.id} className="grid gap-2 py-2">
								<p className="whitespace-pre-line">{q.body}</p>
								<By entry={q} />
								{m.writes && (
									<DialogButton wide label="Answer">
										<EntryForm matter={m} kind="answer" refersTo={q.id} />
									</DialogButton>
								)}
							</li>
						))}
					</ul>
					{m.writes && (
						<DialogButton wide label="Ask a question">
							<EntryForm matter={m} kind="question" />
						</DialogButton>
					)}
				</section>
			)}
			<section className={card}>
				<h2 className="text-lg font-semibold">Log</h2>
				{m.writes && (
					<div>
						<DialogButton label="Add an entry" className={primary} wide>
							<EntryForm matter={m} />
						</DialogButton>
					</div>
				)}
				<ol className="divide-y">
					{m.entries.map((e) => (
						<LogEntry key={e.id} entry={e} matter={m} />
					))}
					{!m.entries.length && <li className="py-2">Nothing yet.</li>}
				</ol>
			</section>
			<Parties matter={m} />
			<div className={card}>
				<Correspondence kind="matter" id={m.id} />
				<p className={small}>
					Opened{" "}
					{m.createdAt.toLocaleDateString("en-US", { dateStyle: "medium" })} by{" "}
					{m.opener}. Each time somebody opens this matter, the audit log
					records it.
				</p>
			</div>
		</div>
	);
}
function Subject({ subject: s }: { subject: Matter["subjects"][number] }) {
	const { access } = useRouteContext({ from: "/app" });
	const label = `${subjectKinds[s.kind]}: ${s.label}`;
	if (s.kind === "parcel" || s.kind === "instrument")
		return access.actions.includes("properties.view") ? (
			<Link
				to="/app/ownership"
				search={{ tab: s.kind === "parcel" ? "land" : "documents" }}
				className="underline"
			>
				{label}
			</Link>
		) : (
			<span>{label}</span>
		);
	return access.actions.includes(
		s.kind === "vendor" ? "vendors.view" : "properties.view",
	) ? (
		<RecordLink id={s.record} className="underline">
			{label}
		</RecordLink>
	) : (
		<span>{label}</span>
	);
}
function Unlink({
	matter,
	id,
	label,
}: {
	matter: string;
	id: string;
	label: string;
}) {
	const client = useQueryClient();
	const [failed, setFailed] = useState(false);
	return (
		<button
			type="button"
			aria-label={`Unlink ${label}`}
			title={failed ? "Could not unlink. Try again." : "Unlink"}
			className="px-1"
			onClick={async () => {
				const { error } = await saveMatter({
					data: { action: "unlink", id: matter, subjectId: id },
				});
				setFailed(!!error);
				if (!error) await client.invalidateQueries({ queryKey: ["matters"] });
			}}
		>
			×
		</button>
	);
}
function LinkRecord({ id }: { id: string }) {
	const [kind, setKind] = useState<SubjectKind>("property");
	const [search, setSearch] = useState("");
	const query = useQuery({
		queryKey: ["matter-records", kind, search],
		queryFn: () => findSubjects({ data: { kind, search } }),
		retry: false,
		gcTime: 0,
	});
	return (
		<Save
			label="Link"
			build={(d) => ({
				action: "link",
				id,
				subject: { kind, id: value(d, "record") },
			})}
		>
			<div className={grid}>
				<label>
					Type
					<select
						className={input}
						value={kind}
						onChange={(e) => setKind(e.target.value as SubjectKind)}
					>
						{Object.entries(subjectKinds).map(([key, label]) => (
							<option key={key} value={key}>
								{label}
							</option>
						))}
					</select>
				</label>
				<label>
					Find
					<input
						type="search"
						className={input}
						maxLength={120}
						value={search}
						onChange={(e) => setSearch(e.target.value)}
					/>
				</label>
				<label>
					Record
					<select name="record" required className={input} key={kind + search}>
						<option value="">
							{query.isError ? "You cannot see these records" : "Choose"}
						</option>
						{query.data?.map((r) => (
							<option key={r.id} value={r.id}>
								{r.label}
							</option>
						))}
					</select>
				</label>
			</div>
		</Save>
	);
}
function Next({ matter: m }: { matter: Matter }) {
	const open = m.actions.filter((t) => t.status !== "complete");
	const done = m.actions.filter((t) => t.status === "complete");
	if (!m.actions.length && !m.manages) return null;
	return (
		<section className={card}>
			<h2 className="text-lg font-semibold">Next actions</h2>
			{!open.length && <p>Nothing is due.</p>}
			<ul className="divide-y">
				{open.map((t) => (
					<li key={`${t.id}-${t.revision}`} className="grid gap-2 py-2">
						<p>
							<span className="font-medium">{t.title}</span> ·{" "}
							{t.dueOn ? `Due ${displayDay(t.dueOn)}` : "No due date"}{" "}
							{t.dueOn && t.dueOn < today() && (
								<span className={alertTag}>Overdue</span>
							)}
						</p>
						{t.note && <p className={small}>{t.note}</p>}
						{m.manages && (
							<DialogButton label="Done" title="Record an action as done">
								<Save
									label="Record as done"
									build={(d) => ({
										action: "done",
										id: m.id,
										taskId: t.id,
										revision: t.revision,
										note: value(d, "note"),
									})}
								>
									<label>
										What was done
										<input
											name="note"
											required
											maxLength={2000}
											className={input}
										/>
									</label>
								</Save>
							</DialogButton>
						)}
					</li>
				))}
			</ul>
			{done.length > 0 && (
				<details>
					<summary className="cursor-pointer">Done · {done.length}</summary>
					<ul className="divide-y">
						{done.map((t) => (
							<li key={t.id} className="py-1">
								{t.title}
								{t.note && ` · ${t.note}`}
							</li>
						))}
					</ul>
				</details>
			)}
			{m.manages && m.status !== "closed" && (
				<DialogButton wide label="Add a next action">
					<Save
						label="Add action"
						build={(d) => ({
							action: "next",
							id: m.id,
							title: value(d, "title"),
							dueOn: value(d, "dueOn"),
						})}
					>
						<div className={grid}>
							<label>
								Action
								<input
									name="title"
									required
									maxLength={180}
									className={input}
								/>
							</label>
							<label>
								Due date
								<input
									type="date"
									name="dueOn"
									className={input}
									title="Shows in the checklist of the responsible office under Meetings"
								/>
							</label>
						</div>
					</Save>
				</DialogButton>
			)}
		</section>
	);
}
function By({ entry: e }: { entry: Entry }) {
	return (
		<p className={small}>
			{[
				displayDay(e.occurredOn),
				e.party && `From ${e.party}`,
				`${e.party ? "Written down" : "Written"} by ${[e.office, e.author].filter(Boolean).join(", ")}`,
			]
				.filter(Boolean)
				.join(" · ")}
		</p>
	);
}
function LogEntry({ entry: e, matter: m }: { entry: Entry; matter: Matter }) {
	const earlier = m.entries.find((x) => x.id === e.refersTo);
	const corrections = m.entries.filter(
		(x) => x.refersTo === e.id && x.kind !== "answer",
	);
	return (
		<li className="grid gap-1 py-3">
			<p>
				<span className={tag}>{entryKinds[e.kind]}</span>{" "}
				{corrections.length > 0 && (
					<span className={alertTag}>Corrected later</span>
				)}
			</p>
			{earlier && (
				<p className={`${small} border-l-2 pl-2`}>
					{e.kind === "answer" ? "Answers" : "Corrects"}:{" "}
					{earlier.body.slice(0, 160)}
				</p>
			)}
			<p className="whitespace-pre-line">{e.body}</p>
			{e.files.map((f, i) =>
				f.id ? (
					<a
						key={f.id}
						className="justify-self-start underline"
						href={fileOf("documents", f.id)}
					>
						{f.name}
					</a>
				) : (
					// biome-ignore lint/suspicious/noArrayIndexKey: a file nobody names here has no other key
					<p key={i} className={small}>
						A library document you cannot open.
					</p>
				),
			)}
			<By entry={e} />
			{m.writes && (
				<DialogButton wide label="Correct">
					<EntryForm matter={m} kind={e.kind} corrects={e} />
				</DialogButton>
			)}
		</li>
	);
}
function EntryForm({
	matter: m,
	kind,
	refersTo,
	corrects,
}: {
	matter: Matter;
	kind?: Entry["kind"];
	refersTo?: string;
	corrects?: Entry;
}) {
	// An answer that is corrected stays an answer to its question.
	const target =
		corrects?.kind === "answer"
			? corrects.refersTo
			: (corrects?.id ?? refersTo);
	return (
		<Save
			label={
				corrects
					? "Add correction"
					: kind === "question"
						? "Add question"
						: kind === "answer"
							? "Add answer"
							: "Add entry"
			}
			build={(d) => ({
				action: "entry",
				id: m.id,
				kind: kind ?? (value(d, "kind") as Entry["kind"]),
				occurredOn: value(d, "occurredOn"),
				party: value(d, "party"),
				body: value(d, "body"),
				...(target ? { refersTo: target } : {}),
				files: value(d, "file") ? [value(d, "file")] : [],
			})}
		>
			<div className={grid}>
				{!kind && (
					<label>
						Kind
						<select name="kind" className={input}>
							{Object.entries(entryKinds)
								.filter(([id]) => id !== "question" && id !== "answer")
								.map(([id, label]) => (
									<option key={id} value={id}>
										{label}
									</option>
								))}
						</select>
					</label>
				)}
				<label>
					Date
					<input
						type="date"
						name="occurredOn"
						required
						defaultValue={corrects?.occurredOn ?? today()}
						className={input}
					/>
				</label>
				<label>
					Who it came from
					<input
						name="party"
						maxLength={200}
						defaultValue={corrects?.party ?? ""}
						className={input}
						title="Leave it blank for your own words"
					/>
				</label>
				<EvidenceField
					kind="matter"
					label="Attachment"
					name="file"
					empty="None"
					options={m.documents}
					className={input}
				/>
			</div>
			<label>
				What was said or done
				<textarea
					name="body"
					required
					maxLength={8000}
					defaultValue={corrects?.body}
					className={`${input} min-h-24`}
				/>
			</label>
		</Save>
	);
}
function Parties({ matter: m }: { matter: Matter }) {
	const [chosen, setChosen] = useState("");
	const [told, setTold] = useState("");
	const current = m.parties.filter((p) => !p.revokedAt);
	if (!current.length && !m.manages) return null;
	return (
		<section className={card}>
			<h2 className="text-lg font-semibold">People added by name</h2>
			{!current.length && <p>Nobody is added.</p>}
			<ul className="divide-y">
				{current.map((p) => (
					<li key={p.id} className="flex flex-wrap items-center gap-3 py-2">
						<p className="min-w-0 grow">
							<span className="font-medium">{p.name}</span> · {p.role} ·{" "}
							{p.write ? "Reads and adds entries" : "Reads only"}
							{p.endsOn && ` · Until ${displayDay(p.endsOn)}`}{" "}
							{!p.active && (
								<span
									className={tag}
									title="The account holds no office or access now, or the last day passed"
								>
									No access now
								</span>
							)}
						</p>
						{m.manages && (
							<Save
								quiet
								label="Remove"
								build={() => ({ action: "remove", id: m.id, partyId: p.id })}
							/>
						)}
					</li>
				))}
			</ul>
			{m.manages && (
				<DialogButton wide label="Add a person">
					<Save
						label="Give access"
						done={async () => {
							setChosen("");
							const held = await heldAmong({ data: [chosen] }).catch(() => []);
							setTold(
								`Access given. The message to ${chosen} is queued for delivery. ${willHold(held.length, 1)}`,
							);
						}}
						build={(d) => ({
							action: "invite",
							id: m.id,
							userId: value(d, "userId"),
							role: value(d, "role"),
							write: value(d, "write") === "yes",
							endsOn: value(d, "endsOn"),
						})}
					>
						<div className={grid}>
							<label>
								Account
								<select
									name="userId"
									required
									className={input}
									onChange={(e) => {
										setTold("");
										setChosen(
											m.accounts.find((a) => a.id === e.target.value)?.email ??
												"",
										);
									}}
								>
									<option value="">Choose</option>
									{m.accounts.map((a) => (
										<option key={a.id} value={a.id}>
											{a.name} · {a.email}
										</option>
									))}
								</select>
								<span className={small}>
									Invite an attorney or another adviser under Offices and access
									first.
								</span>
							</label>
							<label>
								Role in this matter
								<input name="role" required maxLength={80} className={input} />
							</label>
							<label>
								What they can do
								<select name="write" className={input}>
									<option value="yes">Read and add entries</option>
									<option value="no">Read only</option>
								</select>
							</label>
							<label>
								Last day
								<input type="date" name="endsOn" className={input} />
								<span className={small}>
									Optional. Their access to this matter stops by itself on this
									day. Without one it lasts until somebody removes them.
								</span>
							</label>
						</div>
						<p>
							The person gets an email that names no matter and links to the
							sign-in.
						</p>
						<HeldNotice addresses={chosen ? [chosen] : []} />
					</Save>
				</DialogButton>
			)}
			{told && <p role="status">{told}</p>}
		</section>
	);
}
