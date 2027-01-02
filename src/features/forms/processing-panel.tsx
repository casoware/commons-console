import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { DialogButton, DialogForm, SaidContext } from "#/components/dialog";
import { apart } from "#/features/access/labels";
import { fileOf } from "#/features/references/names";
import { RecordLink } from "#/features/references/reference";
import { formatAmount } from "../accounting/journal";
import { shortAddress } from "../properties/address";
import { field, primary } from "../site/published";
import { Destination } from "./destination";
import { quote } from "./fee";
import {
	loadProcessing,
	type readRequest,
	updateProcessing,
} from "./forms.functions";
import { Packet } from "./packet";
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
	const [notice, set] = useState("");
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
	async function submit(form: FormData) {
		const v = (name: string) => String(form.get(name) ?? "");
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
					evidenceId: v("evidence") || null,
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
		set("");
		try {
			const { error } = await updateProcessing({ data: change });
			if (error) {
				set(error);
				return false;
			}
			set("Recorded.");
			await client.invalidateQueries({ queryKey: ["requests"] });
			return true;
		} catch {
			set("Could not confirm. Refresh before trying again.");
			return false;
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
		<SaidContext value={notice}>
			<section className="surface min-w-0 space-y-3">
				<h4 className="font-semibold">
					{data.template === "closing" ? "Closing request" : "Form fee"}
				</h4>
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
					<DialogButton label="Verify the request" className={primary} wide>
						<DialogForm
							save={submit}
							label="Verify and route to treasury"
							className={grid}
						>
							<input type="hidden" name="kind" value="verify" />
							{desk.recorded && data.closing?.propertyId ? (
								<p className="col-span-full">
									Property · {data.closing.home}
									<input
										type="hidden"
										name="home"
										value={data.closing.propertyId}
									/>
								</p>
							) : (
								home
							)}
							{party}
							{/* Nobody sent a file with what the board recorded itself. */}
							{!desk.recorded && (
								<label>
									Evidence reviewed
									<select
										className={field}
										name="evidence"
										defaultValue=""
										required
									>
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
							)}
							<label>
								{desk.recorded
									? "Authority, and how you checked it"
									: "Authority and verified delivery address"}
								<textarea className={field} required name="authority" />
							</label>
							<div>
								<span className="text-xs">Treasury reviewer or mailbox</span>
								<Destination assign />
							</div>
							<label>
								<input type="checkbox" required /> Confirm requester authority,
								home and payer
							</label>
						</DialogForm>
					</DialogButton>
				)}
				{desk.invoice && (
					<RecordLink id={desk.invoice} className="underline">
						Open invoice
					</RecordLink>
				)}
				{desk.issue && amount && fee && (
					<DialogButton label="Issue invoice" className={primary} wide>
						<DialogForm save={submit} label="Issue invoice" className={grid}>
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
								<select
									className={field}
									name="account"
									required
									defaultValue=""
								>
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
						</DialogForm>
					</DialogButton>
				)}
				{verified && !verified.revokedAt && access.prepare && (
					<DialogButton label="Prepare statement">
						<DialogForm save={submit} label="Prepare new statement">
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
						</DialogForm>
					</DialogButton>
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
								{item.date} · {item.ref} ·{" "}
								{formatAmount(BigInt(item.remaining))}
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
						{/* The requester has it from the link. Here nobody may have one. */}
						{desk.recorded &&
							!i &&
							releasedAt &&
							!verified?.revokedAt &&
							access.release && <Packet packet={{ id, asOf, documents: [] }} />}
						{!i && !releasedAt && !verified?.revokedAt && access.release && (
							<DialogButton
								label={
									desk.releaseOK
										? desk.recorded && !desk.destination
											? "Release the statement"
											: "Release to verified requester"
										: "Payment required for release"
								}
								disabled={!desk.releaseOK}
								className={`${primary} justify-self-start`}
							>
								<DialogForm save={submit} label="Release">
									<input name="kind" type="hidden" value="release" />
									<input name="packet" type="hidden" value={id} />
									<label>
										<input type="checkbox" required /> I reviewed the figures,
										documents and requester.
									</label>
								</DialogForm>
							</DialogButton>
						)}
					</article>
				))}
				{verified && !verified.revokedAt && access.revoke && (
					<DialogButton label="Revoke authority">
						<DialogForm save={submit} label="Revoke statement access">
							<input name="kind" type="hidden" value="revoke" />
							<label>
								Reason
								<input className={field} name="reason" required />
							</label>
						</DialogForm>
					</DialogButton>
				)}
			</section>
		</SaidContext>
	);
}
