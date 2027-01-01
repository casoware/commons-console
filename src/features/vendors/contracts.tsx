import { type FormEvent, useState } from "react";
import { apart } from "#/features/access/labels";
import { formatAmount } from "../accounting/journal";
import { input, primary } from "../accounting/style";
import { encode } from "./intake";
import {
	Amount,
	card,
	type Data,
	dollars,
	field,
	form,
	hint,
	row,
	type Save,
	split,
} from "./view";

type Props = { data: Data; save: Save };
const kinds = {
	service: "Service",
	agreement: "Contract or proposal",
	insurance: "Insurance certificate",
	license: "License",
	tax: "Tax document",
};
const titles = "cursor-pointer font-semibold";
function Day({
	name,
	label,
	required,
}: {
	name: string;
	label: string;
	required?: boolean;
}) {
	return (
		<label className="min-w-0">
			{label}
			<input className={input} type="date" name={name} required={required} />
		</label>
	);
}
function Vendor({
	data,
	select,
}: {
	data: Data;
	select?: (id: string) => void;
}) {
	return (
		<label>
			Vendor
			<select
				required
				className={input}
				defaultValue=""
				name="vendorId"
				onChange={(e) => select?.(e.target.value)}
			>
				<option disabled value="">
					Choose vendor
				</option>
				{data.list
					.filter((v) => v.active)
					.map((v) => (
						<option key={v.id} value={v.id}>
							{v.displayName}
						</option>
					))}
			</select>
		</label>
	);
}
function close(f: HTMLFormElement) {
	f.reset();
	f.closest("details")?.removeAttribute("open");
}
function BidForm({ data, save }: Props) {
	async function submit(e: FormEvent<HTMLFormElement>) {
		const element = e.currentTarget,
			d = form(e);
		if (
			await save({
				action: "bid",
				vendorId: field(d, "vendorId"),
				project: field(d, "project"),
				received: field(d, "received"),
				scope: field(d, "scope"),
				cents: dollars(d),
				basis: field(d, "basis"),
			})
		)
			close(element);
	}
	const { contracts, proposals } = data.contracts;
	const active = [...new Set(proposals.map((b) => b.project))].filter(
		(x) => !contracts.some((c) => c.project === x),
	);
	return (
		<details className={card}>
			<summary className={titles}>Add proposal or competing bid</summary>
			<form className={split} onSubmit={submit}>
				<label>
					Project
					<input
						className={input}
						required
						list="open-projects"
						placeholder="Type or choose to compare"
						name="project"
						maxLength={120}
					/>
					<datalist id="open-projects">
						{active.map((x) => (
							<option key={x} value={x}>
								{x}
							</option>
						))}
					</datalist>
				</label>
				<Vendor data={data} />
				<Amount label="Price" />
				<label>
					Price basis
					<input className={input} required name="basis" maxLength={120} />
				</label>
				<Day label="Received" name="received" required />
				<label>
					Service scope
					<textarea required name="scope" className={input} />
				</label>
				<button className={primary} type="submit">
					Save proposal
				</button>
			</form>
		</details>
	);
}
function Award({ data, save, bidId }: { bidId: string } & Props) {
	const { resolutions } = data.contracts;
	async function submit(e: FormEvent<HTMLFormElement>) {
		const element = e.currentTarget,
			d = form(e),
			day = (name: string) => field(d, name) || null;
		if (
			await save({
				action: "award",
				resolutionId: field(d, "resolutionId"),
				bidId,
				rationale: field(d, "rationale"),
				starts: field(d, "starts"),
				ends: day("ends"),
				expiresReminder: day("expiresReminder"),
				renewOpens: day("renewOpens"),
				renewBy: day("renewBy"),
				renewReminder: day("renewReminder"),
				cancelOpens: day("cancelOpens"),
				cancelBy: day("cancelBy"),
				cancelReminder: day("cancelReminder"),
			})
		)
			close(element);
	}
	return (
		<details>
			<summary className={titles}>Record board selection</summary>
			{!resolutions.length ? (
				<p>No available adopted board resolutions with approved minutes.</p>
			) : (
				<form className="mt-3 grid gap-3" onSubmit={submit}>
					<label>
						Board resolution
						<select
							className={input}
							name="resolutionId"
							defaultValue=""
							required
						>
							<option value="" disabled>
								Choose resolution
							</option>
							{apart(resolutions, (r) => `${r.meeting} · ${r.title}`).map(
								(r) => (
									<option key={r.id} value={r.id}>
										{r.label}
									</option>
								),
							)}
						</select>
					</label>
					<label>
						Selection rationale
						<textarea name="rationale" className={input} required />
					</label>
					<div className="grid min-w-0 gap-3 sm:grid-cols-3">
						<Day label="Starts" name="starts" required />
						<Day label="Ends" name="ends" />
						<Day label="Expiry reminder" name="expiresReminder" />
						{["renew", "cancel"].map((k) => (
							<fieldset
								key={k}
								className="col-span-full grid min-w-0 gap-3 sm:grid-cols-3"
							>
								<legend className="font-semibold">
									{k === "renew" ? "Renewal" : "Cancellation"} notice
								</legend>
								<Day label="Window opens" name={`${k}Opens`} />
								<Day label="Deadline" name={`${k}By`} />
								<Day label="Reminder" name={`${k}Reminder`} />
							</fieldset>
						))}
					</div>
					<p className={hint}>
						Only dated reminders reach the responsible office. Selection closes
						this project to further bids.
					</p>
					<button type="submit" className={primary}>
						Confirm contract
					</button>
				</form>
			)}
		</details>
	);
}
function HistoryForm({ data, save }: Props) {
	const [kind, setKind] = useState<keyof typeof kinds>("service");
	const [vendorId, select] = useState("");
	const [error, warn] = useState("");
	const [busy, setBusy] = useState(false);
	const { history, proposals } = data.contracts;
	async function submit(e: FormEvent<HTMLFormElement>) {
		const element = e.currentTarget,
			d = form(e),
			f = d.get("file");
		warn("");
		setBusy(true);
		try {
			if (f instanceof File && f.size > 4500000) {
				warn("Choose a file up to 4.5 MB.");
				return;
			}
			if (
				await save({
					action: "record",
					vendorId,
					kind,
					label: field(d, "label"),
					details: field(d, "details"),
					effective: field(d, "effective"),
					expires: field(d, "expires") || null,
					remind: field(d, "remind") || null,
					replaces: field(d, "replaces") || null,
					bidId: field(d, "bidId") || null,
					file:
						f instanceof File && f.size
							? { name: f.name, body: await encode(f) }
							: undefined,
				})
			) {
				close(element);
				setKind("service");
				select("");
			}
		} catch {
			warn("Could not attach the file.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<details className={card}>
			<summary className={titles}>
				{data.access.changePrivate
					? "Add service or restricted record"
					: "Add service"}
			</summary>
			<form onSubmit={submit} className={split}>
				<Vendor data={data} select={select} />
				<label>
					Record type
					<select
						className={input}
						value={kind}
						onChange={(e) => setKind(e.target.value as keyof typeof kinds)}
					>
						{Object.entries(kinds)
							.filter(([k]) => k === "service" || data.access.changePrivate)
							.map(([k, v]) => (
								<option key={k} value={k}>
									{v}
								</option>
							))}
					</select>
				</label>
				<label>
					Title
					<input required className={input} name="label" maxLength={120} />
				</label>
				<Day
					label={kind === "service" ? "Service date" : "Effective date"}
					name="effective"
					required
				/>
				<label>
					Related proposal
					<select key={vendorId} className={input} name="bidId">
						<option value="">None</option>
						{proposals
							.filter((b) => b.vendorId === vendorId)
							.map((b) => (
								<option key={b.id} value={b.id}>
									{b.project} · {b.received} · {formatAmount(b.cents)}
								</option>
							))}
					</select>
				</label>
				<label>
					Replaces
					<select key={vendorId + kind} className={input} name="replaces">
						<option value="">New record</option>
						{history
							.filter(
								(h) =>
									h.vendorId === vendorId &&
									h.kind === kind &&
									!history.some((v) => v.replaces === h.id),
							)
							.map((h) => (
								<option key={h.id} value={h.id}>
									{h.label} · {h.effective}
								</option>
							))}
					</select>
				</label>
				{kind !== "service" && (
					<>
						<Day label="Expires" name="expires" />
						<Day label="Reminder" name="remind" />
					</>
				)}
				<label>
					{kind === "service"
						? "Service notes visible in directory"
						: "Restricted status and coverage"}
					<textarea name="details" className={input} required />
				</label>
				{data.access.changePrivate && (
					<label>
						Restricted file
						<input className={input} name="file" type="file" />
					</label>
				)}
				{error && <p role="alert">{error}</p>}
				<button className={primary} type="submit" disabled={busy}>
					Save record
				</button>
			</form>
		</details>
	);
}
export function Contracts(props: Props) {
	const { data } = props;
	const { contracts, proposals, history, attachments, today } = data.contracts;
	const [search, find] = useState("");
	const matches = (s: string) =>
		s.toLowerCase().includes(search.trim().toLowerCase());
	const vendor = (id: string) => data.list.find((v) => v.id === id);
	const office = (id: string) =>
		data.positions.find((o) => o.id === vendor(id)?.responsibleOfficeId)
			?.title ?? "No responsible office";
	const projects = [...new Set(proposals.map((b) => b.project))];
	function window(
		label: string,
		opens: string | null,
		by: string | null,
		reminder: string | null,
	) {
		return (
			by && (
				<p
					className={
						reminder && reminder <= today && today < by ? "font-semibold" : hint
					}
				>
					{label} {opens && `${opens} to `}
					{by}
					{reminder && ` · Reminder ${reminder}`}
				</p>
			)
		);
	}
	return (
		<>
			<div className={split}>
				{data.access.edit && (
					<>
						<BidForm {...props} />
						<HistoryForm {...props} />
					</>
				)}
			</div>
			<label>
				Find project or vendor
				<input
					type="search"
					className={input}
					value={search}
					onChange={(e) => find(e.target.value)}
				/>
			</label>
			<h2 className="text-lg font-semibold">Proposals and contracts</h2>
			{!projects.length && <p>No proposals recorded.</p>}
			{projects.map((project) => {
				const bids = proposals.filter((b) => b.project === project);
				if (
					!bids.some((b) =>
						matches(`${project} ${vendor(b.vendorId)?.displayName}`),
					)
				)
					return null;
				const signed = contracts.find((c) => c.project === project);
				return (
					<article className={card} key={project}>
						<h3 className="text-base font-semibold">{project}</h3>
						{bids.map((b) => (
							<div className="grid gap-2 border-t pt-3" key={b.id}>
								<div className={row}>
									<strong>{vendor(b.vendorId)?.displayName}</strong>
									<span className="tabular-nums">
										{formatAmount(b.cents)} · {b.basis}
									</span>
									<span className={hint}>{b.received}</span>
								</div>
								<p className="whitespace-pre-wrap">{b.scope}</p>
								{!signed && data.access.award && vendor(b.vendorId)?.active && (
									<Award {...props} bidId={b.id} />
								)}
								{signed?.bidId === b.id && (
									<div className="grid gap-1 rounded-md bg-muted p-3">
										<strong>
											Selected · {signed.starts}
											{signed.ends && ` to ${signed.ends}`}
										</strong>
										<p>
											{signed.resolution
												? `${signed.meeting} · ${signed.resolution}`
												: "Board resolution on file"}
										</p>
										<p>{signed.rationale}</p>
										<p>{office(b.vendorId)}</p>
										{window(
											"Renewal",
											signed.renewOpens,
											signed.renewBy,
											signed.renewReminder,
										)}
										{window(
											"Cancellation",
											signed.cancelOpens,
											signed.cancelBy,
											signed.cancelReminder,
										)}
										{window(
											"Expiry",
											null,
											signed.ends,
											signed.expiresReminder,
										)}
									</div>
								)}
							</div>
						))}
					</article>
				);
			})}
			<h2 className="text-lg font-semibold">Service and records</h2>
			{!history.length && <p>No records available.</p>}
			{history.map((h) => {
				const b = proposals.find((v) => v.id === h.bidId);
				const attachment = attachments.find((f) => f.recordId === h.id);
				const replaced = history.some(
					(next) => next.replaces === h.id && next.effective <= today,
				);
				return (
					matches(
						`${h.label} ${vendor(h.vendorId)?.displayName} ${b?.project ?? ""}`,
					) && (
						<article key={h.id} className={card}>
							<h3 className="font-semibold">
								{vendor(h.vendorId)?.displayName} · {h.label}{" "}
								{replaced && "· Replaced"}
							</h3>
							<p className={hint}>
								{kinds[h.kind]} · {h.effective}{" "}
								{b && ` · ${b.project} · ${b.received}`}
							</p>
							<p className="whitespace-pre-wrap">{h.details}</p>
							{h.expires && <p>{office(h.vendorId)}</p>}
							{window("Expiry", null, h.expires, h.remind)}
							{attachment && (
								<a
									className="underline"
									href={`/api/vendor-record?id=${attachment.id}`}
									download
								>
									{attachment.name}
								</a>
							)}
						</article>
					)
				);
			})}
		</>
	);
}
