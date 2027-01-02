import { type FormEvent, useState } from "react";
import { Actions, DialogButton, useClose } from "#/components/dialog";
import { type Column, Listing } from "#/components/listing";
import { Search, Toolbar } from "#/components/section";
import { apart } from "#/features/access/labels";
import { fileOf } from "#/features/references/names";
import { useOpenRecord } from "#/features/references/record";
import { Reference } from "#/features/references/reference";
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
	sheet,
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
function BidForm({ data, save }: Props) {
	const close = useClose();
	async function submit(e: FormEvent<HTMLFormElement>) {
		const d = form(e);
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
			close();
	}
	const { contracts, proposals } = data.contracts;
	const active = [...new Set(proposals.map((b) => b.project))].filter(
		(x) => !contracts.some((c) => c.project === x),
	);
	return (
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
			<Actions>
				<button className={primary} type="submit">
					Save proposal
				</button>
			</Actions>
		</form>
	);
}
/** The dates of a contract, and when somebody is reminded of them. */
function readTerms(d: FormData) {
	const day = (name: string) => field(d, name) || null;
	return {
		starts: field(d, "starts"),
		ends: day("ends"),
		expiresReminder: day("expiresReminder"),
		renewOpens: day("renewOpens"),
		renewBy: day("renewBy"),
		renewReminder: day("renewReminder"),
		cancelOpens: day("cancelOpens"),
		cancelBy: day("cancelBy"),
		cancelReminder: day("cancelReminder"),
	};
}
const Notices = () => (
	<>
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
	</>
);
/** What the board decided, where that is on record. */
function Decision({ data }: { data: Data }) {
	const { resolutions } = data.contracts;
	return (
		<>
			<label>
				Board resolution (optional)
				<select className={input} name="resolutionId" defaultValue="">
					<option value="">None</option>
					{apart(resolutions, (r) => `${r.meeting} · ${r.title}`).map((r) => (
						<option key={r.id} value={r.id}>
							{r.label}
						</option>
					))}
				</select>
			</label>
			<label>
				Note (optional)
				<textarea name="rationale" className={input} />
			</label>
		</>
	);
}
/** A contract that exists already, in one form. */
function ContractForm({ data, save }: Props) {
	const close = useClose();
	const [error, warn] = useState("");
	const [busy, setBusy] = useState(false);
	async function submit(e: FormEvent<HTMLFormElement>) {
		const d = form(e);
		const file = d.get("file");
		warn("");
		if (file instanceof File && file.size > 4500000)
			return warn("Choose a file up to 4.5 MB.");
		setBusy(true);
		try {
			const saved = await save({
				action: "contract",
				vendorId: field(d, "vendorId"),
				project: field(d, "project"),
				scope: field(d, "scope"),
				basis: field(d, "basis"),
				cents: dollars(d),
				resolutionId: field(d, "resolutionId") || null,
				rationale: field(d, "rationale"),
				...readTerms(d),
				file:
					file instanceof File && file.size
						? { name: file.name, body: await encode(file) }
						: undefined,
			});
			if (saved) close();
		} catch {
			warn("Could not attach the file.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<form className={split} onSubmit={submit}>
			<Vendor data={data} />
			<label>
				Contract for
				<input
					className={input}
					required
					name="project"
					maxLength={120}
					placeholder="Landscaping 2026"
				/>
			</label>
			<Amount />
			<label>
				Amount is
				<select className={input} name="basis" defaultValue="per year">
					{["per year", "per month", "per visit", "in total"].map((basis) => (
						<option key={basis}>{basis}</option>
					))}
				</select>
			</label>
			<Day label="Starts" name="starts" required />
			<Day label="Ends (optional)" name="ends" />
			{data.access.changePrivate && (
				<label className="sm:col-span-2">
					Signed contract (optional, restricted)
					<input className={input} name="file" type="file" />
				</label>
			)}
			<details className="sm:col-span-2">
				<summary className="cursor-pointer font-medium">
					What it covers, reminders and the decision
				</summary>
				<div className={`mt-3 ${sheet}`}>
					<label>
						What it covers
						<textarea name="scope" className={input} maxLength={5000} />
					</label>
					<Decision data={data} />
					<div className="grid min-w-0 gap-3 sm:grid-cols-3">
						<Day label="Reminder before it ends" name="expiresReminder" />
						<Notices />
					</div>
				</div>
			</details>
			{error && (
				<p role="alert" className="sm:col-span-2">
					{error}
				</p>
			)}
			<Actions>
				<button type="submit" className={primary} disabled={busy}>
					Save contract
				</button>
			</Actions>
		</form>
	);
}
function Award({ data, save, bidId }: { bidId: string } & Props) {
	const close = useClose();
	async function submit(e: FormEvent<HTMLFormElement>) {
		const d = form(e);
		if (
			await save({
				action: "award",
				resolutionId: field(d, "resolutionId") || null,
				bidId,
				rationale: field(d, "rationale"),
				...readTerms(d),
			})
		)
			close();
	}
	return (
		<form className={sheet} onSubmit={submit}>
			<Decision data={data} />
			<div className="grid min-w-0 gap-3 sm:grid-cols-3">
				<Day label="Starts" name="starts" required />
				<Day label="Ends" name="ends" />
				<Day label="Expiry reminder" name="expiresReminder" />
				<Notices />
			</div>
			<p className={hint}>
				Only dated reminders reach the responsible office. Selection closes this
				project to further bids.
			</p>
			<Actions>
				<button type="submit" className={primary}>
					Confirm contract
				</button>
			</Actions>
		</form>
	);
}
function HistoryForm({ data, save }: Props) {
	const [kind, setKind] = useState<keyof typeof kinds>("service");
	const [vendorId, select] = useState("");
	const [error, warn] = useState("");
	const [busy, setBusy] = useState(false);
	const { history, proposals } = data.contracts;
	const close = useClose();
	async function submit(e: FormEvent<HTMLFormElement>) {
		const d = form(e),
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
				close();
			}
		} catch {
			warn("Could not attach the file.");
		} finally {
			setBusy(false);
		}
	}
	return (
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
								{[b.project, b.received, formatAmount(b.cents)]
									.filter(Boolean)
									.join(" · ")}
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
			<Actions>
				<button className={primary} type="submit" disabled={busy}>
					Save record
				</button>
			</Actions>
		</form>
	);
}
type Bid = Data["contracts"]["proposals"][number];
type Project = {
	// The first proposal, which the address names.
	id: string;
	project: string;
	bids: Bid[];
	vendors: string;
	selected: string;
	from: string;
	cents: number;
};
const projectId = (p: Project) => p.project;
const firstBid = (p: Project) => p.id;
const projectColumns: Column<Project>[] = [
	{ title: "Project", value: (p) => p.project, opens: true },
	{
		title: "Bids",
		// A contract that was recorded as it is had none.
		value: (p) => p.bids.filter((b) => b.received).length,
		amount: true,
	},
	{ title: "Vendors", value: (p) => p.vendors, wide: true },
	{ title: "Selected", value: (p) => p.selected },
	{ title: "From", value: (p) => p.from, wide: true },
	{
		title: "Price",
		hint: "Of the selected bid, or the lowest one",
		value: (p) => p.cents,
		show: (p) => formatAmount(p.cents),
		amount: true,
	},
];
type Kept = Data["contracts"]["history"][number] & {
	vendor: string;
	project?: string;
	replaced: boolean;
};
const keptId = (h: Kept) => h.id;
const keptColumns: Column<Kept>[] = [
	{ title: "Date", value: (h) => h.effective },
	{ title: "Record", value: (h) => h.label, opens: true },
	{ title: "Vendor", value: (h) => h.vendor },
	{ title: "Kind", value: (h) => kinds[h.kind], wide: true },
	{ title: "Expires", value: (h) => h.expires ?? "", wide: true },
	{
		title: "State",
		value: (h) => (h.replaced ? "Replaced" : "Current"),
		wide: true,
	},
];
/** What the heading of the page adds. */
export const NewContractRecord = (props: Props) => (
	<>
		<DialogButton
			label={
				props.data.access.changePrivate
					? "New service or record"
					: "New service"
			}
			wide
		>
			<HistoryForm {...props} />
		</DialogButton>
		<DialogButton
			label="New proposal"
			className={props.data.access.contract ? undefined : primary}
			wide
		>
			<BidForm {...props} />
		</DialogButton>
		{props.data.access.contract && (
			<DialogButton
				label="Record a contract"
				hint="One that is in force already. A proposal or a resolution is not needed."
				className={primary}
				wide
			>
				<ContractForm {...props} />
			</DialogButton>
		)}
	</>
);
export function Contracts(props: Props) {
	const { data } = props;
	const { contracts, proposals, history, attachments, today } = data.contracts;
	const asked = useOpenRecord()?.id;
	const [search, find] = useState("");
	const matches = (s: string) =>
		s.toLowerCase().includes(search.trim().toLowerCase());
	const vendor = (id: string) => data.list.find((v) => v.id === id);
	const office = (id: string) =>
		data.positions.find((o) => o.id === vendor(id)?.responsibleOfficeId)
			?.title ?? "No responsible office";
	const named = (id: string) => vendor(id)?.displayName ?? "";
	const projects = [...new Set(proposals.map((b) => b.project))].map(
		(project) => {
			const bids = proposals.filter((b) => b.project === project);
			const signed = contracts.find((c) => c.project === project);
			const chosen = bids.find((b) => b.id === signed?.bidId);
			return {
				id: bids[0].id,
				project,
				bids,
				vendors: bids.map((b) => named(b.vendorId)).join(", "),
				selected: chosen ? named(chosen.vendorId) : "",
				from: signed?.starts ?? "",
				cents: chosen?.cents ?? Math.min(...bids.map((b) => b.cents)),
			};
		},
	);
	const found = projects.filter((p) => matches(`${p.project} ${p.vendors}`));
	const kept = history.map((h) => ({
		...h,
		vendor: named(h.vendorId),
		project: proposals.find((v) => v.id === h.bidId)?.project,
		replaced: history.some(
			(next) => next.replaces === h.id && next.effective <= today,
		),
	}));
	const foundKept = kept.filter((h) =>
		matches(`${h.label} ${h.vendor} ${h.project ?? ""}`),
	);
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
			<Toolbar label="Contracts" className="pb-2">
				<Search
					label="Find a project or vendor"
					value={search}
					onChange={find}
				/>
			</Toolbar>
			<h2 className="text-lg font-semibold">Proposals and contracts</h2>
			<Listing
				label="Proposals and contracts"
				rows={found}
				all={projects}
				// Any proposal for a project opens it.
				open={projects.find((p) => p.bids.some((b) => b.id === asked))?.project}
				columns={projectColumns}
				id={projectId}
				record={firstBid}
				empty={
					proposals.length ? "Nothing found." : "No contracts or proposals yet."
				}
				detail={({ project, bids }) => {
					const signed = contracts.find((c) => c.project === project);
					return (
						<article className={card} key={project}>
							<h4 className="text-base font-semibold">{project}</h4>
							{bids.map((b) => (
								<div className="grid gap-2 border-t pt-3" key={b.id}>
									<div className={row}>
										<strong>{vendor(b.vendorId)?.displayName}</strong>
										<span className="tabular-nums">
											{formatAmount(b.cents)} · {b.basis}
										</span>
										<span className={hint}>{b.received}</span>
										<Reference id={b.id} />
									</div>
									{b.scope && <p className="whitespace-pre-wrap">{b.scope}</p>}
									{!signed &&
										data.access.award &&
										vendor(b.vendorId)?.active && (
											<div>
												<DialogButton
													label="Record board selection"
													title={`Select ${named(b.vendorId)} · ${b.project}`}
													wide
												>
													<Award {...props} bidId={b.id} />
												</DialogButton>
											</div>
										)}
									{signed?.bidId === b.id && (
										<div className="grid gap-1 border-l-2 border-primary pl-3">
											<strong>
												{b.received ? "Selected" : "Contract"} · {signed.starts}
												{signed.ends && ` to ${signed.ends}`}
											</strong>
											{signed.linked && (
												<p>
													{signed.resolution
														? `${signed.meeting} · ${signed.resolution}`
														: "Board resolution on file"}
												</p>
											)}
											{signed.rationale && <p>{signed.rationale}</p>}
											<p>{office(b.vendorId)}</p>
											{attachments
												.filter((file) =>
													history.some(
														(h) => h.id === file.recordId && h.bidId === b.id,
													),
												)
												.map((file) => (
													<a
														key={file.id}
														className="underline"
														href={fileOf("vendor-record", file.id)}
														download
													>
														{file.name}
													</a>
												))}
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
				}}
			/>
			<h2 className="text-lg font-semibold">Service and records</h2>
			<Listing
				label="Service and records"
				rows={foundKept}
				all={kept}
				columns={keptColumns}
				id={keptId}
				empty={
					history.length ? "No matching records." : "No records available."
				}
				detail={(h) => {
					const b = proposals.find((v) => v.id === h.bidId);
					const attachment = attachments.find((f) => f.recordId === h.id);
					return (
						<article key={h.id} className={card}>
							<h4 className="font-semibold">
								{h.vendor} · {h.label} {h.replaced && "· Replaced"}
							</h4>
							<p className={hint}>
								{kinds[h.kind]} · {h.effective}{" "}
								{b &&
									` · ${[b.project, b.received].filter(Boolean).join(" · ")}`}
							</p>
							<p className="whitespace-pre-wrap">{h.details}</p>
							{h.expires && <p>{office(h.vendorId)}</p>}
							{window("Expiry", null, h.expires, h.remind)}
							{attachment && (
								<a
									className="underline"
									href={fileOf("vendor-record", attachment.id)}
									download
								>
									{attachment.name}
								</a>
							)}
						</article>
					);
				}}
			/>
		</>
	);
}
