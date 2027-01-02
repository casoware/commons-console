import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { useState } from "react";
import {
	Actions,
	DialogButton,
	SaidContext,
	useClose,
} from "#/components/dialog";
import { apart } from "#/features/access/labels";
import { fileOf } from "#/features/references/names";
import { RecordLink } from "#/features/references/reference";
import { button, input, primary } from "../accounting/style";
import { EvidenceField } from "../documents/evidence-field";
import {
	editCorrespondence,
	readCorrespondence,
} from "./correspondence.functions";
import { type Anchor, type Command, type Target, types } from "./input";

const stacked = "grid min-w-0 gap-2";
export function Correspondence({
	bare,
	...raw
}: Anchor & {
	// Under a heading of the page, without one of its own.
	bare?: boolean;
}) {
	const anchor: Anchor = { kind: raw.kind, id: raw.id };
	const { user, access } = useRouteContext({ from: "/app" });
	const [open, toggle] = useState(false);
	if (!access.actions.includes("correspondence.view"))
		return bare ? (
			<p className="text-xs text-muted-foreground">
				You cannot see linked records.
			</p>
		) : null;
	const panel = (
		<Panel
			key={user.id + access.officeId + anchor.id}
			anchor={anchor}
			scope={user.id + access.officeId}
		/>
	);
	if (bare) return panel;
	return (
		<details
			className="min-w-0 border-t py-2 text-sm [overflow-wrap:anywhere]"
			onToggle={(e) => toggle(e.currentTarget.open)}
		>
			<summary className="cursor-pointer font-medium">
				{anchor.kind === "thread" ? "Linked records" : "Correspondence"}
			</summary>
			{open && panel}
		</details>
	);
}
type Write = (
	form: HTMLFormElement,
	build: (v: (key: string) => string) => Command,
) => Promise<boolean>;
function Panel({ anchor, scope }: { anchor: Anchor; scope: string }) {
	const client = useQueryClient(),
		[busy, setBusy] = useState(false),
		[notice, set] = useState("");
	const query = useLinks(anchor, scope);
	const data = query.data;
	if (!data || query.isError)
		return (
			<p>{query.isError ? "Current access required." : "Checking links…"}</p>
		);
	const save: Write = async (f, build) => {
		const d = new FormData(f);
		setBusy(true);
		set("");
		try {
			await editCorrespondence({
				data: build((name) => String(d.get(name) ?? "")),
			});
			await client.invalidateQueries({ queryKey: ["correspondence"] });
			set("Recorded.");
			return true;
		} catch {
			set("Check access and whether this record is already linked.");
			return false;
		} finally {
			setBusy(false);
		}
	};
	const withdraw = (id: string, target: Target, thread: string | null) => (
		<DialogButton label="Withdraw" className="text-xs underline">
			<Withdraw {...{ save, id, target, thread }} />
		</DialogButton>
	);
	const thread = anchor.kind === "thread";
	return (
		<SaidContext value={notice}>
			<fieldset disabled={busy} className="mt-2 grid min-w-0 gap-3">
				{notice && <p role="status">{notice}</p>}
				{data.sources.map((item) => (
					<RecordLink key={item.id} id={item.id} className="underline">
						{types[item.kind]} · {item.label}
					</RecordLink>
				))}
				{!data.linked.length && !data.contacts.length && (
					<p className="text-muted-foreground">Nothing linked.</p>
				)}
				{data.linked.map((r) => (
					<div key={r.id} className="border-l-2 pl-2">
						<RecordLink className="underline" id={r.target}>
							{r.kind === "thread" ? "Email" : types[r.kind]} ·{" "}
							{r.label || "No subject"}
						</RecordLink>
						<p className="text-xs text-muted-foreground">
							Linked by {r.name} · {r.day.slice(0, 10)}{" "}
							{r.editable && withdraw(r.id, r.record, r.thread)}
						</p>
					</div>
				))}
				{!thread &&
					data.contacts.map((r) => (
						<div key={r.id} className="border-l-2 pl-2">
							<p>
								{r.occurred} · {r.direction} {r.channel} · {r.contact}
							</p>
							<p className="whitespace-pre-line">{r.summary}</p>
							{r.file && (
								<a className="underline" href={fileOf("documents", r.file)}>
									{r.name}
								</a>
							)}
							<p className="text-xs text-muted-foreground">
								Recorded by {r.actor}{" "}
								{data.edit && withdraw(r.id, anchor, null)}
							</p>
						</div>
					))}
				{data.edit && (
					<div className="flex flex-wrap gap-2">
						<DialogButton label={thread ? "Link a record" : "Link a thread"}>
							<LinkForm anchor={anchor} scope={scope} save={save} />
						</DialogButton>
						{/* A matter has its own log of calls and letters. */}
						{!thread && anchor.kind !== "matter" && (
							<DialogButton label="Record a call or letter">
								<LogForm
									anchor={anchor}
									save={save}
									documents={data.documents}
								/>
							</DialogButton>
						)}
					</div>
				)}
			</fieldset>
		</SaidContext>
	);
}
function useLinks(
	anchor: Anchor,
	scope: string,
	category: Target["kind"] = "property",
	search = "",
) {
	return useQuery({
		queryKey: ["correspondence", scope, anchor, category, search],
		queryFn: () => readCorrespondence({ data: { anchor, category, search } }),
		retry: false,
		gcTime: 0,
		refetchInterval: 30000,
		placeholderData: (previous) => previous,
	});
}
function Withdraw({
	save,
	id,
	target,
	thread,
}: {
	save: Write;
	id: string;
	target: Target;
	thread: string | null;
}) {
	const close = useClose();
	return (
		<form
			className={stacked}
			onSubmit={async (e) => {
				e.preventDefault();
				if (
					await save(e.currentTarget, (v) => ({
						action: "withdraw",
						id,
						thread,
						target,
						reason: v("reason"),
					}))
				)
					close();
			}}
		>
			<label>
				Reason
				<input className={input} required name="reason" />
			</label>
			<Actions>
				<button className={primary} type="submit">
					Confirm withdrawal
				</button>
			</Actions>
		</form>
	);
}
function LinkForm({
	anchor,
	scope,
	save,
}: {
	anchor: Anchor;
	scope: string;
	save: Write;
}) {
	const close = useClose();
	const thread = anchor.kind === "thread";
	const [category, select] = useState<Target["kind"]>("property");
	const [search, find] = useState("");
	const options = useLinks(anchor, scope, category, search).data?.options ?? [];
	return (
		<div className={stacked}>
			{thread && (
				<label>
					Record type
					<select
						className={input}
						value={category}
						onChange={(e) => select(e.target.value as Target["kind"])}
					>
						{Object.entries(types).map(([k, v]) => (
							<option value={k} key={k}>
								{v}
							</option>
						))}
					</select>
				</label>
			)}
			<form
				className="flex min-w-0 gap-2"
				onSubmit={(e) => {
					e.preventDefault();
					find(String(new FormData(e.currentTarget).get("search") ?? ""));
				}}
			>
				<input
					aria-label="Find a record by label or ID"
					placeholder="Label or ID"
					name="search"
					type="search"
					className={input}
					maxLength={120}
				/>
				<button className={button} type="submit">
					Find
				</button>
			</form>
			<form
				className={stacked}
				onSubmit={async (e) => {
					e.preventDefault();
					if (
						await save(e.currentTarget, (v) => ({
							action: "link",
							target: thread ? { kind: category, id: v("id") } : anchor,
							thread: thread ? anchor.id : v("id"),
						}))
					)
						close();
				}}
			>
				<select
					aria-label="Matching records"
					className={input}
					name="id"
					required
					defaultValue=""
				>
					<option value="" disabled>
						{options.length ? "Choose a match" : "Nothing found"}
					</option>
					{apart(options, (o) => o.label).map((o) => (
						<option key={o.id} value={o.id}>
							{o.label}
						</option>
					))}
				</select>
				<Actions>
					<button type="submit" className={primary}>
						Link {thread ? "record" : "thread"}
					</button>
				</Actions>
			</form>
		</div>
	);
}
function LogForm({
	anchor,
	save,
	documents,
}: {
	anchor: Anchor;
	save: Write;
	documents: Awaited<ReturnType<typeof readCorrespondence>>["documents"];
}) {
	const close = useClose();
	return (
		<form
			className={stacked}
			onSubmit={async (e) => {
				e.preventDefault();
				if (
					await save(e.currentTarget, (v) => ({
						action: "log",
						target: anchor as Target,
						channel: v("channel") === "postal" ? "postal" : "telephone",
						direction: v("direction") === "outgoing" ? "outgoing" : "incoming",
						contact: v("contact"),
						summary: v("summary"),
						occurred: v("occurred"),
						evidence: v("evidence") || null,
					}))
				)
					close();
			}}
		>
			<label>
				Channel
				<select name="channel" className={input}>
					<option value="telephone">Telephone</option>
					<option value="postal">Postal mail</option>
				</select>
			</label>
			<label>
				Direction
				<select name="direction" className={input}>
					<option value="incoming">Incoming</option>
					<option value="outgoing">Outgoing</option>
				</select>
			</label>
			<label>
				Date
				<input type="date" className={input} required name="occurred" />
			</label>
			<label>
				Contact
				<input className={input} name="contact" required maxLength={250} />
			</label>
			<label>
				Summary
				<textarea className={input} name="summary" required maxLength={2000} />
			</label>
			<EvidenceField
				kind="contact"
				label="Evidence"
				name="evidence"
				empty="None"
				options={documents}
				className={input}
			/>
			<Actions>
				<button type="submit" className={primary}>
					Save interaction
				</button>
			</Actions>
		</form>
	);
}
