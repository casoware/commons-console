import { useState } from "react";
import { Correspondence } from "#/features/correspondence/panel";
import { formatAmount } from "../accounting/journal";
import { button, input, primary } from "../accounting/style";
import { Activity } from "./timeline";
import {
	Amount,
	card,
	type Data,
	dollars,
	field,
	form,
	hint,
	Person,
	row,
	type Save,
	split,
	type Vendor,
} from "./view";

function Profile({ data, save, v }: { data: Data; save: Save; v?: Vendor }) {
	return (
		<form
			className="mt-3 grid gap-3"
			onSubmit={async (event) => {
				const element = event.currentTarget;
				const d = form(event);
				const ok = await save({
					action: "profile",
					record: v ? { id: v.id, revision: v.revision } : undefined,
					profile: {
						displayName: field(d, "displayName"),
						legalName: field(d, "legalName"),
						categories: [
							...new Set(
								field(d, "categories")
									.split(",")
									.map((x) => x.trim())
									.filter(Boolean),
							),
						],
						contacts: field(d, "contacts"),
						preferred: field(d, "preferred"),
						terms: field(d, "terms"),
						notes: field(d, "notes"),
						assignments: field(d, "assignments"),
						responsibleOfficeId: field(d, "office") || null,
					},
				});
				if (ok && !v) element.reset();
			}}
		>
			<div className={split}>
				<label>
					Display name
					<input
						className={input}
						name="displayName"
						required
						maxLength={120}
						defaultValue={v?.displayName}
					/>
				</label>
				<label>
					Legal name
					<input
						className={input}
						name="legalName"
						required
						maxLength={120}
						defaultValue={v?.legalName}
					/>
				</label>
				<label>
					Services, comma separated
					<input
						className={input}
						name="categories"
						required
						defaultValue={v?.categories.join(", ")}
					/>
				</label>
				<label>
					Responsible officer
					<select
						name="office"
						defaultValue={v?.responsibleOfficeId ?? ""}
						className={input}
					>
						<option value="">Unassigned</option>
						{data.positions.map((o) => (
							<option key={o.id} value={o.id}>
								{o.title}
							</option>
						))}
					</select>
				</label>
				{(
					["contacts", "preferred", "terms", "assignments", "notes"] as const
				).map((key) => (
					<label key={key}>
						{
							{
								contacts: "Contact names, phone and email",
								preferred: "Preferred contact and method",
								terms: "Payment terms",
								assignments: "Assigned work",
								notes: "Directory notes",
							}[key]
						}
						<textarea
							className={input}
							maxLength={5000}
							name={key}
							defaultValue={v?.[key]}
						/>
					</label>
				))}
			</div>
			<p className={hint}>
				Keep tax, remittance and payment details in the restricted record.
			</p>
			<button type="submit" className={primary}>
				{v ? "Save vendor" : "Add vendor"}
			</button>
		</form>
	);
}

function Private({
	data,
	v,
	save,
	opened,
	toggle,
}: {
	data: Data;
	v: Vendor;
	save: Save;
	opened: boolean;
	toggle: () => void;
}) {
	const current = data.details;
	return (
		<div className={card}>
			<button
				type="button"
				className={button}
				aria-expanded={opened}
				onClick={toggle}
			>
				{opened ? "Hide restricted details" : "Open restricted details"}
			</button>
			{opened && current && (
				<form
					key={current.revision}
					onSubmit={async (e) => {
						const d = form(e);
						if (
							await save({
								action: "private",
								id: v.id,
								revision: current.revision,
								details: {
									tax: field(d, "tax"),
									payment: field(d, "payment"),
									remittance: field(d, "remittance"),
								},
							})
						)
							toggle();
					}}
				>
					<fieldset
						className="grid gap-3"
						disabled={!data.access.changePrivate}
					>
						<label>
							Tax details
							<textarea
								className={input}
								name="tax"
								autoComplete="off"
								defaultValue={current.tax}
							/>
						</label>
						<label>
							Payment instructions
							<textarea
								className={input}
								name="payment"
								autoComplete="off"
								defaultValue={current.payment}
							/>
						</label>
						<label>
							Remittance address
							<textarea
								className={input}
								name="remittance"
								autoComplete="off"
								defaultValue={current.remittance}
							/>
						</label>
						{data.access.changePrivate && (
							<button type="submit" className={primary}>
								Save restricted details
							</button>
						)}
					</fieldset>
				</form>
			)}
		</div>
	);
}
export function Directory({
	data,
	save,
	privateId,
	select,
}: {
	data: Data;
	save: Save;
	privateId?: string;
	select: (value?: string) => void;
}) {
	const [service, setService] = useState("");
	const target =
		typeof window === "undefined"
			? null
			: new URLSearchParams(window.location.search).get("vendor");
	const [name, setName] = useState(target ?? "");
	const [active, setActive] = useState(
		data.list.find((row) => row.id === target)?.active ?? true,
	);
	const services = [...new Set(data.list.flatMap((v) => v.categories))].sort();
	const rows = data.list.filter(
		(v) =>
			v.active === active &&
			(!service || v.categories.includes(service)) &&
			[v.id, v.displayName, v.legalName].some((s) =>
				s.toLowerCase().includes(name.toLowerCase()),
			),
	);
	return (
		<>
			{data.access.edit && (
				<details className={card}>
					<summary className="cursor-pointer font-semibold">New vendor</summary>
					<Profile data={data} save={save} />
				</details>
			)}
			<div className={split}>
				<label>
					Find vendor
					<input
						type="search"
						className={input}
						value={name}
						onChange={(e) => setName(e.target.value)}
					/>
				</label>
				<label>
					Service
					<select
						value={service}
						onChange={(e) => setService(e.target.value)}
						className={input}
					>
						<option value="">All services</option>
						{services.map((s) => (
							<option key={s}>{s}</option>
						))}
					</select>
				</label>
			</div>
			<div className={row}>
				{[true, false].map((value) => (
					<button
						type="button"
						key={String(value)}
						aria-pressed={value === active}
						className={value === active ? primary : button}
						onClick={() => setActive(value)}
					>
						{value ? "Active" : "Retired"}
					</button>
				))}
			</div>
			{!rows.length && <p>No matching vendors.</p>}
			{rows.map((v) => {
				const bills = data.bills.filter((b) => b.vendorId === v.id);
				const open = bills
					.filter((b) => b.state === "approved" || b.state === "partial")
					.reduce((n, b) => n + BigInt(b.cents - b.settled), 0n);
				return (
					<article key={v.id} className={card}>
						<div className={row}>
							<h2 className="mr-auto text-base font-semibold">
								{v.displayName}
							</h2>
							{data.access.bills && (
								<span className="tabular-nums">{formatAmount(open)} open</span>
							)}
							<button
								type="button"
								className={button}
								onClick={() => navigator.clipboard.writeText(v.id)}
							>
								Copy ID
							</button>
						</div>
						<p>
							{v.legalName} · {v.categories.join(", ")} ·{" "}
							{data.positions.find((o) => o.id === v.responsibleOfficeId)
								?.title ?? "Unassigned"}
						</p>
						<Correspondence kind="vendor" id={v.id} />
						<Activity id={v.id} />
						<details>
							<summary className="cursor-pointer">Contacts and work</summary>
							<dl className="mt-2 grid grid-cols-[30%_1fr] gap-2 whitespace-pre-wrap">
								<dt>Contacts</dt>
								<dd>{v.contacts || "—"}</dd>
								<dt>Preference</dt>
								<dd>{v.preferred || "—"}</dd>
								<dt>Terms</dt>
								<dd>{v.terms || "—"}</dd>
								<dt>Assignments</dt>
								<dd>{v.assignments || "—"}</dd>
								<dt>Notes</dt>
								<dd>{v.notes || "—"}</dd>
							</dl>
						</details>
						{data.access.edit && (
							<details key={v.revision}>
								<summary className="cursor-pointer">Edit vendor</summary>
								<Profile data={data} save={save} v={v} />
								<button
									type="button"
									className={`${button} mt-3`}
									onClick={() =>
										save({
											action: "archive",
											id: v.id,
											revision: v.revision,
											active: !v.active,
										})
									}
								>
									{v.active ? "Retire vendor" : "Restore vendor"}
								</button>
							</details>
						)}
						{data.access.private && (
							<Private
								data={data}
								v={v}
								save={save}
								opened={privateId === v.id}
								toggle={() => select(privateId === v.id ? undefined : v.id)}
							/>
						)}
					</article>
				);
			})}
		</>
	);
}

export function Authority({ data, save }: { data: Data; save: Save }) {
	const { manage, conflict } = data.access;
	return (
		<>
			{manage && <Limits data={data} save={save} />}
			{(conflict || data.conflicts.length > 0) && (
				<h2 className="text-lg font-semibold">Conflicts</h2>
			)}
			{conflict && (
				<form
					className={card}
					onSubmit={(e) => {
						const d = form(e);
						void save({
							action: "conflict",
							userId: field(d, "userId"),
							vendorId: field(d, "vendorId"),
						});
					}}
				>
					<div className={split}>
						<label>
							Vendor
							<select
								name="vendorId"
								defaultValue=""
								className={input}
								required
							>
								<option value="" disabled>
									Choose a vendor
								</option>
								{data.list.map((v) => (
									<option key={v.id} value={v.id}>
										{v.displayName}
									</option>
								))}
							</select>
						</label>
						<Person data={data} />
					</div>
					<button className={button} type="submit">
						Block conflicted reviewer
					</button>
				</form>
			)}
			{data.conflicts.map((c) => (
				<div className={row} key={c.id}>
					{c.person} · {c.vendor ?? "a payee you have no right to see"}
					{manage && (
						<button
							type="button"
							className={button}
							onClick={() => save({ action: "clear", id: c.id })}
						>
							Clear conflict
						</button>
					)}
				</div>
			))}
		</>
	);
}

function Limits({ data, save }: { data: Data; save: Save }) {
	return (
		<>
			<h2 className="text-lg font-semibold">Approval authority</h2>
			<p>
				Nobody approves a bill until a limit is set and enabled here. A limit
				belongs to an office or a person, and delegates share it. Approving
				posts the bill. Nobody decides their own reimbursement.
			</p>
			{!data.authority.length && (
				<p>
					No office or person may approve yet. Give one the right Accounting:
					approve under Offices and access first.
				</p>
			)}
			{data.authority.map((g) => (
				<form
					key={g.id + (g.rule?.revision ?? 0)}
					className={card}
					onSubmit={(event) => {
						const d = form(event);
						void save({
							action: "authority",
							grantId: g.id,
							maximum: d.has("unlimited") ? null : dollars(d),
							allowPreparer: field(d, "preparer") === "allow",
							enabled: d.has("enabled"),
							revision: g.rule?.revision ?? 0,
						});
					}}
				>
					<h3 className="font-semibold">
						{g.office ?? g.person}
						{g.endsAt ? ` · Ends ${g.endsAt.toLocaleDateString()}` : ""}
					</h3>
					{g.office && (
						<p className={hint}>
							{g.holders ? `Held by ${g.holders}` : "Nobody holds this office"}
						</p>
					)}
					<div className={split}>
						<Amount label="Maximum" required={false} value={g.rule?.maximum} />
						<label>
							May one person enter and approve the same bill?
							<select
								className={input}
								name="preparer"
								defaultValue={g.rule?.allowPreparer ? "allow" : "deny"}
							>
								<option value="deny">No</option>
								<option value="allow">Yes</option>
							</select>
						</label>
					</div>
					<div className={row}>
						<label>
							<input
								type="checkbox"
								name="unlimited"
								defaultChecked={g.rule?.maximum === null}
							/>{" "}
							No amount limit
						</label>
						<label>
							<input
								type="checkbox"
								name="enabled"
								defaultChecked={g.rule?.enabled}
							/>{" "}
							Enabled
						</label>
						<button className={primary} type="submit">
							Save authority
						</button>
					</div>
				</form>
			))}
		</>
	);
}
