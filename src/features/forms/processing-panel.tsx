import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { apart } from "#/features/access/labels";
import { fileOf } from "#/features/references/names";
import { RecordLink } from "#/features/references/reference";
import { formatAmount } from "../accounting/journal";
import { shortAddress } from "../properties/address";
import { button, field, primary } from "../site/published";
import { Destination } from "./destination";
import { quote } from "./fee";
import {
	loadProcessing,
	type readRequest,
	updateProcessing,
} from "./forms.functions";
import type { Processing } from "./processing";

type Request = Awaited<ReturnType<typeof readRequest>>;
const grid = "grid min-w-0 gap-3 sm:grid-cols-2";
export function ProcessingPanel({
	data,
	scope,
}: {
	data: Request;
	scope: string;
}) {
	const client = useQueryClient();
	const [busy, setBusy] = useState(false),
		[notice, set] = useState("");
	const { id, version, fee } = data;
	const query = useQuery({
		queryKey: ["requests", scope, id, version, "processing"],
		queryFn: () => loadProcessing({ data: id }),
		retry: false,
		gcTime: 0,
	});
	const desk = query.data;
	if (!desk || query.isError) return null;
	const { verified, confirmed, access } = desk;
	const amount = fee && quote(fee, data.answers);
	async function submit(e: FormEvent<HTMLFormElement>) {
		e.preventDefault();
		const form = new FormData(e.currentTarget),
			v = (name: string) => String(form.get(name) ?? "");
		const base = { id, version };
		let change: Processing;
		switch (v("kind")) {
			case "verify":
				change = {
					...base,
					kind: "verify",
					propertyId: v("home"),
					payerId: v("payer"),
					authority: v("authority"),
					route: v("route"),
					evidenceId: v("evidence"),
				};
				break;
			case "issue":
				change = {
					...base,
					kind: "issue",
					propertyId: verified?.propertyId ?? (v("home") || null),
					payerId: verified?.payerId ?? v("payer"),
					issue: v("issue"),
					due: v("due") || null,
					accountId: v("account"),
					fundId: v("fund"),
					confirmed: true,
				};
				break;
			case "prepare":
				change = {
					...base,
					kind: "prepare",
					documents: form.getAll("doc").map(String),
					asOf: v("asOf"),
					notes: v("notes"),
				};
				break;
			case "release":
				change = {
					...base,
					kind: "release",
					packet: v("packet"),
					confirmed: true,
				};
				break;
			default:
				change = { ...base, kind: "revoke", reason: v("reason") };
		}
		setBusy(true);
		set("");
		try {
			const { error } = await updateProcessing({ data: change });
			if (error) return set(error);
			set("Recorded.");
			await client.invalidateQueries({ queryKey: ["requests"] });
		} catch {
			set("Could not confirm. Refresh before trying again.");
		} finally {
			setBusy(false);
		}
	}
	const party = (
		<label>
			Payer
			<select className={field} required name="payer" defaultValue="">
				<option disabled value="">
					Choose a person or entity
				</option>
				{apart(desk.parties, (p) => p.name).map((p) => (
					<option key={p.id} value={p.id}>
						{p.label}
					</option>
				))}
			</select>
		</label>
	);
	const home = (
		<label>
			Property
			<select className={field} required name="home" defaultValue="">
				<option disabled value="">
					Choose a home
				</option>
				{desk.homes.map((h) => (
					<option key={h.id} value={h.id}>
						{h.name}
					</option>
				))}
			</select>
		</label>
	);
	return (
		<fieldset
			disabled={busy}
			className="min-w-0 space-y-3 rounded-lg border p-3"
		>
			<legend className="font-semibold">
				{data.template === "closing" ? "Closing request" : "Form fee"}
			</legend>
			{notice && <p role="status">{notice}</p>}
			{desk.destination && data.template === "closing" && (
				<p>Requester email · {desk.destination}</p>
			)}
			{verified && confirmed && (
				<div>
					<p>
						{verified.revokedAt ? "Authority revoked" : "Verified"} ·{" "}
						{shortAddress(confirmed.street)} · {confirmed.payer}
					</p>
					<p>{verified.authority}</p>
				</div>
			)}
			{desk.checkAuthority && (
				<form className={grid} onSubmit={submit}>
					<input type="hidden" name="kind" value="verify" />
					{home}
					{party}
					<label>
						Evidence reviewed
						<select className={field} name="evidence" defaultValue="" required>
							<option disabled value="">
								Choose an attachment
							</option>
							{data.attachments.map((f) => (
								<option key={f.id} value={f.id}>
									{f.name}
								</option>
							))}
						</select>
					</label>
					<label>
						Authority and verified delivery address
						<textarea className={field} required name="authority" />
					</label>
					<div>
						<span className="text-xs">Treasury reviewer or mailbox</span>
						<Destination assign />
					</div>
					<label>
						<input type="checkbox" required /> Confirm requester authority, home
						and payer
					</label>
					<button type="submit" className={primary}>
						Verify and route to treasury
					</button>
				</form>
			)}
			{desk.invoice && (
				<RecordLink id={desk.invoice} className="underline">
					Open invoice
				</RecordLink>
			)}
			{desk.issue && amount && fee && (
				<form className={grid} onSubmit={submit}>
					<input type="hidden" name="kind" value="issue" />
					{!verified && party}
					{!verified && fee.payer === "owner" && home}
					<label>
						Fund
						<select className={field} name="fund" required defaultValue="">
							<option disabled value="">
								Choose a fund
							</option>
							{desk.funds.map((f) => (
								<option key={f.id} value={f.id}>
									{f.name}
								</option>
							))}
						</select>
					</label>
					<label>
						Income account
						<select className={field} name="account" required defaultValue="">
							<option disabled value="">
								Choose account
							</option>
							{desk.income.map((a) => (
								<option key={a.id} value={a.id}>
									{a.code} · {a.name}
								</option>
							))}
						</select>
					</label>
					<label>
						Issue date
						<input type="date" className={field} required name="issue" />
					</label>
					{fee.due === "date" && (
						<label>
							Payment due
							<input type="date" className={field} required name="due" />
						</label>
					)}
					<label>
						<input type="checkbox" required /> Confirm payer and post{" "}
						{formatAmount(amount.total)}
					</label>
					<button className={primary} type="submit">
						Issue invoice
					</button>
				</form>
			)}
			{verified && !verified.revokedAt && access.prepare && (
				<form className="grid min-w-0 gap-3" onSubmit={submit}>
					<input type="hidden" name="kind" value="prepare" />
					<label>
						Statement as of
						<input type="date" name="asOf" className={field} required />
					</label>
					<label>
						Additional items for requester
						<textarea name="notes" className={field} />
					</label>
					{!!desk.documents.length && <h4>Current public documents</h4>}
					{desk.documents.map((d) => (
						<label key={d.id}>
							<input type="checkbox" name="doc" value={d.id} /> {d.name}
						</label>
					))}
					<button type="submit" className={button}>
						Prepare new statement
					</button>
				</form>
			)}
			{desk.history.map(({ id, asOf, snapshot: r, releasedAt }, i) => (
				<article key={id} className="grid min-w-0 gap-2 border-t pt-3">
					<strong>
						{asOf} · {i ? "Superseded" : releasedAt ? "Released" : "Prepared"}
					</strong>
					<p>
						{r.association} · {shortAddress(r.street)}
					</p>
					<p>
						Receivables {formatAmount(BigInt(r.receivables))} · Unapplied
						credits {formatAmount(BigInt(r.unapplied))}
					</p>
					{r.open.map((item) => (
						<p key={item.ref}>
							{item.date} · {item.ref} · {formatAmount(BigInt(item.remaining))}
						</p>
					))}
					<p>{r.notes}</p>
					{r.documents.map((d) => (
						<a
							className="underline"
							key={d.id}
							href={fileOf("documents", d.id)}
						>
							{d.name}
						</a>
					))}
					{!i && !releasedAt && !verified?.revokedAt && access.release && (
						<form className="grid gap-2" onSubmit={submit}>
							<input name="kind" type="hidden" value="release" />
							<input name="packet" type="hidden" value={id} />
							<label>
								<input type="checkbox" required /> I reviewed the figures,
								documents and requester.
							</label>
							<button
								disabled={!desk.releaseOK}
								className={primary}
								type="submit"
							>
								{desk.releaseOK
									? "Release to verified requester"
									: "Payment required for release"}
							</button>
						</form>
					)}
				</article>
			))}
			{verified && !verified.revokedAt && access.revoke && (
				<details>
					<summary>Revoke authority</summary>
					<form onSubmit={submit} className={grid}>
						<input name="kind" type="hidden" value="revoke" />
						<label>
							Reason
							<input className={field} name="reason" required />
						</label>
						<button type="submit" className={button}>
							Revoke statement access
						</button>
					</form>
				</details>
			)}
		</fieldset>
	);
}
