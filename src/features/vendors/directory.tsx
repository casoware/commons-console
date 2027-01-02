import { Fragment, useState } from "react";
import { Actions, Dialog, DialogButton, useClose } from "#/components/dialog";
import { type Column, Listing } from "#/components/listing";
import { Filter, Search, Toolbar } from "#/components/section";
import { Correspondence } from "#/features/correspondence/panel";
import { nameOf } from "#/features/references/names";
import { formatAmount } from "../accounting/journal";
import { type Col, Rows } from "../accounting/rows";
import { button, input, primary } from "../accounting/style";
import { Activity } from "./timeline";
import {
	Amount,
	acts,
	card,
	type Data,
	dollars,
	field,
	form,
	hint,
	Person,
	row,
	type Save,
	sheet,
	split,
	type Vendor,
} from "./view";

function Profile({ data, save, v }: { data: Data; save: Save; v?: Vendor }) {
	const close = useClose();
	return (
		<form
			className={sheet}
			onSubmit={async (event) => {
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
				if (ok) close();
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
			<Actions>
				<button type="submit" className={primary}>
					{v ? "Save vendor" : "Add vendor"}
				</button>
			</Actions>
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
		<>
			<button
				type="button"
				className={button}
				aria-haspopup="dialog"
				onClick={toggle}
			>
				Restricted details
			</button>
			{opened && (
				<Dialog title={`Restricted details · ${v.displayName}`} close={toggle}>
					{!current ? (
						<p role="status">Loading…</p>
					) : (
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
									<Actions>
										<button type="submit" className={primary}>
											Save restricted details
										</button>
									</Actions>
								)}
							</fieldset>
						</form>
					)}
				</Dialog>
			)}
		</>
	);
}
type Entry = Vendor & { office: string; open: string };
const vendorId = (v: Entry) => v.id;
const listed: Column<Entry>[] = [
	{ title: "Vendor", value: (v) => v.displayName, opens: true },
	{ title: "Services", value: (v) => v.categories.join(", "), wide: true },
	{ title: "Responsible", value: (v) => v.office, wide: true },
];
const withBills: Column<Entry>[] = [
	...listed,
	{
		title: "Open",
		hint: "Approved bills that are not paid in full",
		value: (v) => Number(v.open),
		show: (v) => formatAmount(BigInt(v.open)),
		amount: true,
	},
];
/** Adds a vendor, from the heading of the directory. */
export const NewVendor = ({ data, save }: { data: Data; save: Save }) => (
	<DialogButton label="New vendor" className={primary} wide>
		<Profile data={data} save={save} />
	</DialogButton>
);
export function Directory({
	data,
	save,
	active,
	privateId,
	select,
}: {
	data: Data;
	save: Save;
	active: boolean;
	privateId?: string;
	select: (value?: string) => void;
}) {
	const [service, setService] = useState("");
	const [name, setName] = useState("");
	const services = [...new Set(data.list.flatMap((v) => v.categories))].sort();
	const all = data.list.map((v) => ({
		...v,
		office:
			data.positions.find((o) => o.id === v.responsibleOfficeId)?.title ??
			"Unassigned",
		open: data.bills
			.filter(
				(b) =>
					b.vendorId === v.id &&
					(b.state === "approved" || b.state === "partial"),
			)
			.reduce((n, b) => n + BigInt(b.cents - b.settled), 0n)
			.toString(),
	}));
	const rows = all.filter(
		(v) =>
			v.active === active &&
			(!service || v.categories.includes(service)) &&
			[nameOf(v.id) ?? "", v.displayName, v.legalName].some((s) =>
				s.toLowerCase().includes(name.toLowerCase()),
			),
	);
	return (
		<>
			<Toolbar label="Vendors" className="pb-2">
				<Search label="Find a vendor" value={name} onChange={setName} />
				<Filter
					label="Service"
					value={service}
					onChange={setService}
					choices={[
						{ id: "", label: "All" },
						...services.map((s) => ({ id: s, label: s })),
					]}
				/>
			</Toolbar>
			<Listing
				label={active ? "Active vendors" : "Retired vendors"}
				rows={rows}
				all={all}
				columns={data.access.bills ? withBills : listed}
				id={vendorId}
				empty="No matching vendors."
				detail={(v) => (
					<article key={v.id} className={card}>
						<div className={row}>
							<h4 className="mr-auto text-base font-semibold">
								{v.displayName}
							</h4>
							{data.access.bills && (
								<span className="tabular-nums">
									{formatAmount(BigInt(v.open))} open
								</span>
							)}
						</div>
						<p>
							{v.legalName} · {v.categories.join(", ")} · {v.office}
						</p>
						<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 whitespace-pre-wrap">
							{(
								[
									["Contacts", v.contacts],
									["Preference", v.preferred],
									["Terms", v.terms],
									["Assignments", v.assignments],
									["Notes", v.notes],
								] as const
							).map(
								([title, said]) =>
									said && (
										<Fragment key={title}>
											<dt className="text-muted-foreground">{title}</dt>
											<dd>{said}</dd>
										</Fragment>
									),
							)}
						</dl>
						<div className={acts}>
							{data.access.edit && (
								<>
									<DialogButton
										label="Edit vendor"
										title={`Edit ${v.displayName}`}
										wide
									>
										<Profile data={data} save={save} v={v} />
									</DialogButton>
									<button
										type="button"
										className={button}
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
								</>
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
						</div>
						<Correspondence kind="vendor" id={v.id} />
						<Activity id={v.id} />
					</article>
				)}
			/>
		</>
	);
}

function Block({ data, save }: { data: Data; save: Save }) {
	const close = useClose();
	return (
		<form
			className={sheet}
			onSubmit={async (e) => {
				const d = form(e);
				if (
					await save({
						action: "conflict",
						userId: field(d, "userId"),
						vendorId: field(d, "vendorId"),
					})
				)
					close();
			}}
		>
			<label>
				Vendor
				<select name="vendorId" defaultValue="" className={input} required>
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
			<Actions>
				<button className={primary} type="submit">
					Block conflicted reviewer
				</button>
			</Actions>
		</form>
	);
}
/** Records a conflict, from the heading of the page. */
export const NewConflict = (props: { data: Data; save: Save }) => (
	<DialogButton label="New conflict" className={primary}>
		<Block {...props} />
	</DialogButton>
);
export function Conflicts({ data, save }: { data: Data; save: Save }) {
	return data.conflicts.length ? (
		<ul className="divide-y border-y">
			{data.conflicts.map((c) => (
				<li className={`${row} min-h-11 py-1`} key={c.id}>
					<span className="mr-auto">
						{c.person} · {c.vendor ?? "a payee you have no right to see"}
					</span>
					{data.access.manage && (
						<button
							type="button"
							className={button}
							onClick={() => save({ action: "clear", id: c.id })}
						>
							Clear conflict
						</button>
					)}
				</li>
			))}
		</ul>
	) : (
		<p>No conflicts recorded.</p>
	);
}

type Authority = Data["authority"][number];
function Limit({ g, save }: { g: Authority; save: Save }) {
	const close = useClose();
	return (
		<form
			className={sheet}
			onSubmit={async (event) => {
				const d = form(event);
				if (
					await save({
						action: "authority",
						grantId: g.id,
						maximum: d.has("unlimited") ? null : dollars(d),
						allowPreparer: field(d, "preparer") === "allow",
						enabled: d.has("enabled"),
						revision: g.rule?.revision ?? 0,
					})
				)
					close();
			}}
		>
			<Amount label="Maximum" required={false} value={g.rule?.maximum} />
			<label>
				<input
					type="checkbox"
					name="unlimited"
					defaultChecked={g.rule?.maximum === null}
				/>{" "}
				No amount limit
			</label>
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
			<label>
				<input
					type="checkbox"
					name="enabled"
					defaultChecked={g.rule?.enabled}
				/>{" "}
				Enabled
			</label>
			<Actions>
				<button className={primary} type="submit">
					Save authority
				</button>
			</Actions>
		</form>
	);
}
const approver = (g: Authority) => g.office ?? g.person ?? "";
const limits = (save: Save): Col<Authority>[] => [
	{
		title: "Office or person",
		value: approver,
		show: (g) => (
			<>
				{approver(g)}
				{g.office && (
					<span className={`block ${hint}`}>
						{g.holders ? `Held by ${g.holders}` : "Nobody holds this office"}
					</span>
				)}
			</>
		),
		grows: true,
	},
	{
		title: "May approve",
		value: (g) =>
			!g.rule?.enabled
				? "Nothing yet"
				: g.rule.maximum === null
					? "Any amount"
					: `Up to ${formatAmount(g.rule.maximum)}`,
	},
	{
		title: "Own entries",
		hint: "Whether one person may enter and approve the same bill",
		value: (g) => (g.rule?.allowPreparer ? "Yes" : "No"),
		wide: true,
	},
	{
		title: "Ends",
		value: (g) => g.endsAt?.toLocaleDateString() ?? "",
		wide: true,
	},
	{
		title: "Actions",
		value: () => "",
		fixed: true,
		show: (g) => (
			<DialogButton label="Change" title={`Limit · ${approver(g)}`}>
				<Limit g={g} save={save} />
			</DialogButton>
		),
	},
];
export function Limits({ data, save }: { data: Data; save: Save }) {
	return (
		<Rows
			label="Who may approve"
			rows={data.authority}
			id={(g) => g.id}
			columns={limits(save)}
			empty="No office or person may approve yet. Give one the right Accounting: approve under Offices and access first."
		/>
	);
}
/** What the heading of the page explains on request. */
export const limitHint =
	"Nobody approves a bill until a limit is set and enabled here. A limit belongs to an office or a person, and delegates share it. Approving posts the bill. Nobody decides their own reimbursement.";
