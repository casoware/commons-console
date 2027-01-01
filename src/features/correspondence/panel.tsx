import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { apart } from "#/features/access/labels";
import { button, input, primary } from "../accounting/style";
import { EvidenceField } from "../documents/evidence-field";
import {
	editCorrespondence,
	readCorrespondence,
} from "./correspondence.functions";
import { type Anchor, type Command, type Target, types } from "./input";

const paths = {
	thread: "inbox?threadId",
	submission: "forms?submission",
	person: "properties?person",
	property: "properties?property",
	entry: "accounting?entry",
	invoice: "billing?invoice",
	payable: "vendors?payable",
	vendor: "vendors?vendor",
	resolution: "meetings?resolution",
	matter: "matters?matter",
};
export const recordUrl = (kind: Anchor["kind"], id: string) =>
	`/app/${paths[kind]}=${id}`;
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
function Panel({ anchor, scope }: { anchor: Anchor; scope: string }) {
	const client = useQueryClient(),
		[category, select] = useState<Target["kind"]>("property"),
		[search, find] = useState(""),
		[busy, setBusy] = useState(false),
		[notice, set] = useState("");
	const query = useQuery({
		queryKey: ["correspondence", scope, anchor, category, search],
		queryFn: () => readCorrespondence({ data: { anchor, category, search } }),
		retry: false,
		gcTime: 0,
		refetchInterval: 30000,
	});
	const data = query.data;
	if (!data || query.isError)
		return (
			<p>{query.isError ? "Current access required." : "Checking links…"}</p>
		);
	async function save(
		e: FormEvent<HTMLFormElement>,
		build: (v: (key: string) => string) => Command,
	) {
		e.preventDefault();
		const f = e.currentTarget,
			d = new FormData(f);
		setBusy(true);
		set("");
		try {
			await editCorrespondence({
				data: build((name) => String(d.get(name) ?? "")),
			});
			f.reset();
			await client.invalidateQueries({ queryKey: ["correspondence"] });
			set("Recorded.");
		} catch {
			set("Check access and whether this record is already linked.");
		} finally {
			setBusy(false);
		}
	}
	function withdraw(id: string, target: Target, thread: string | null) {
		return (
			<details>
				<summary className="cursor-pointer">Withdraw</summary>
				<form
					className={stacked}
					onSubmit={(e) =>
						save(e, (v) => ({
							action: "withdraw",
							id,
							thread,
							target,
							reason: v("reason"),
						}))
					}
				>
					<label>
						Reason
						<input className={input} required name="reason" />
					</label>
					<button className={button} type="submit">
						Confirm withdrawal
					</button>
				</form>
			</details>
		);
	}
	const thread = anchor.kind === "thread";
	return (
		<fieldset disabled={busy} className="mt-2 grid min-w-0 gap-3">
			{notice && <p role="status">{notice}</p>}
			{data.sources.map((item) => (
				<a
					key={item.id}
					href={recordUrl(item.kind, item.id)}
					className="underline"
				>
					{types[item.kind]} · {item.label}
				</a>
			))}
			{!data.linked.length && !data.contacts.length && (
				<p>No visible correspondence.</p>
			)}
			{data.linked.map((r) => (
				<div key={r.id} className="border-l-2 pl-2">
					<a className="underline" href={recordUrl(r.kind, r.target)}>
						{r.kind === "thread" ? "Email" : types[r.kind]} ·{" "}
						{r.label || "No subject"}
					</a>
					<p className="text-xs text-muted-foreground">
						Linked by {r.name} · {r.day.slice(0, 10)}
					</p>
					{r.editable && withdraw(r.id, r.record, r.thread)}
				</div>
			))}
			{!thread &&
				data.contacts.map((r) => (
					<div key={r.id} className="border-l-2 pl-2">
						<p>
							{r.occurred} · {r.direction} {r.channel} · {r.contact}
						</p>
						<p className="whitespace-pre-line">{r.summary}</p>
						<p className="text-xs text-muted-foreground">
							Recorded by {r.actor}
						</p>
						{r.file && (
							<a
								className="underline"
								href={`/api/documents?version=${r.file}`}
							>
								{r.name}
							</a>
						)}
						{data.edit && withdraw(r.id, anchor, null)}
					</div>
				))}
			{data.edit && (
				<>
					<div>
						{thread ? "Record type" : "Find a thread"}
						{thread ? (
							<select
								aria-label="Record type"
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
						) : null}
					</div>
					<form
						className="flex min-w-0 gap-2"
						onSubmit={(e) => {
							e.preventDefault();
							find(String(new FormData(e.currentTarget).get("search") ?? ""));
						}}
					>
						<input
							aria-label="Find a record by label or ID"
							name="search"
							type="search"
							className={input}
							defaultValue={search}
							maxLength={120}
						/>
						<button className={button} type="submit">
							Find
						</button>
					</form>
					<form
						className={stacked}
						onSubmit={(e) =>
							save(e, (v) => ({
								action: "link",
								target: thread ? { kind: category, id: v("id") } : anchor,
								thread: thread ? anchor.id : v("id"),
							}))
						}
					>
						<select
							aria-label="Matching records"
							className={input}
							name="id"
							required
							defaultValue=""
						>
							<option value="" disabled>
								Choose a match
							</option>
							{apart(data.options, (o) => o.label).map((o) => (
								<option key={o.id} value={o.id}>
									{o.label}
								</option>
							))}
						</select>
						<button type="submit" className={button}>
							Link {thread ? "record" : "thread"}
						</button>
					</form>
					{/* A matter has its own log of calls and letters. */}
					{!thread && anchor.kind !== "matter" && (
						<details>
							<summary className="cursor-pointer">
								Record a call or letter
							</summary>
							<form
								className={stacked}
								onSubmit={(e) =>
									save(e, (v) => ({
										action: "log",
										target: anchor,
										channel: v("channel") === "postal" ? "postal" : "telephone",
										direction:
											v("direction") === "outgoing" ? "outgoing" : "incoming",
										contact: v("contact"),
										summary: v("summary"),
										occurred: v("occurred"),
										evidence: v("evidence") || null,
									}))
								}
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
									<input
										type="date"
										className={input}
										required
										name="occurred"
									/>
								</label>
								<label>
									Contact
									<input
										className={input}
										name="contact"
										required
										maxLength={250}
									/>
								</label>
								<label>
									Summary
									<textarea
										className={input}
										name="summary"
										required
										maxLength={2000}
									/>
								</label>
								<EvidenceField
									kind="contact"
									label="Evidence"
									name="evidence"
									empty="None"
									options={data.documents}
									className={input}
								/>
								<button type="submit" className={primary}>
									Save interaction
								</button>
							</form>
						</details>
					)}
				</>
			)}
		</fieldset>
	);
}
