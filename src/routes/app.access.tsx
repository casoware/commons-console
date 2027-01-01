import { createFileRoute, useRouter } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { readAccess, updateAccess } from "#/features/access/access.functions";
import {
	type Action,
	accountantActions,
	actions,
	allowed,
	type Change,
	change,
	grantError,
	type Role,
	roles,
} from "#/features/access/permissions";
import { PropertyPicker } from "#/features/access/picker";
import { SharedCheck } from "#/features/access/shared";
import { StandardRights } from "#/features/access/standard-view";
import { zonedFormat, zonedInstant } from "#/features/access/time";
import { button, input } from "#/features/account/security";
import { addresses, categories } from "#/features/mail/input";
import { willHold } from "#/features/outbound/model";
import { heldAmong } from "#/features/outbound/outbound.functions";
import { finder } from "#/features/properties/address";

export const Route = createFileRoute("/app/access")({
	loader: () => readAccess(),
	gcTime: 0,
	preload: false,
	component: AccessPage,
});
const panel = "grid min-w-0 gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2";
const title = "font-semibold sm:col-span-2";
const label = "min-w-0 text-sm font-medium";
const failed =
	"Could not save. Check for overlapping terms, expired rights or duplicates.";
const accountantLabels: Partial<Record<Action, string>> = {
	"accounting.view": "See the accounts",
	"accounting.export": "Export the accounts",
	"vendors.view": "See vendors",
	"payables.view": "See bills to pay",
	"custody.export": "Export records",
};
type Period = {
	active: boolean;
	startsAt: Date;
	endsAt: Date | null;
	revokedAt: Date | null;
};
function period(row: Period, dates: Intl.DateTimeFormat) {
	return [
		row.revokedAt ? "Revoked" : row.active ? "Active" : "Inactive",
		dates.format(row.startsAt),
		row.endsAt ? dates.format(row.endsAt) : "Until revoked",
	].join(" · ");
}
function AccessPage() {
	const data = Route.useLoaderData();
	const { user } = Route.useRouteContext();
	const router = useRouter();
	const [role, setRole] = useState<Role>("officer");
	const [action, setAction] = useState<Action>("properties.view");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [revision, setRevision] = useState(0);
	const [termId, setTermId] = useState("");
	const [confirm, setConfirm] = useState("");
	const [search, setSearch] = useState("");
	const [invited, setInvited] = useState("");
	const [shared, setShared] = useState(false);
	if (!data) return <p>Access management unavailable.</p>;
	const {
		accounts,
		positions,
		appointments,
		permissions,
		deputies,
		homes,
		zone,
	} = data;
	const dates = zonedFormat(zone);
	const zoneName = zone.replaceAll("_", " ");
	const unused = accounts.filter((a) => !a.verified && !a.closed);
	const account = (id: string | null) =>
		accounts.find((a) => a.id === id)?.name ?? "Visitor";
	const office = (id: string | null) =>
		positions.find((o) => o.id === id)?.title;
	const available = positions.filter((o) => o.kind === role);
	const requiresProperty = role === "resident" || role === "owner";
	const isOffice = role === "committee" || role === "officer";
	const person = (
		<label className={label}>
			Account
			<select name="userId" required className={input} defaultValue="">
				<option disabled value="">
					Choose a person
				</option>
				{accounts
					.filter((a) => !a.closed)
					.map((a) => (
						<option key={a.id} value={a.id}>
							{a.name} · {a.email}
						</option>
					))}
			</select>
		</label>
	);
	const position = (list: typeof positions) => (
		<label className={label}>
			Office or committee
			<select className={input} name="officeId" required defaultValue="">
				<option disabled value="">
					Choose a position
				</option>
				{list.map((o) => (
					<option key={o.id} value={o.id}>
						{o.title}
					</option>
				))}
			</select>
		</label>
	);
	const time = (end: boolean, permanent = false) => (
		<>
			<label className={label}>
				Start in {zoneName} · blank for now
				<input name="startsAt" type="datetime-local" className={input} />
			</label>
			{!permanent && (
				<label className={label}>
					End in {zoneName}
					{end ? " · required" : " · optional"}
					<input
						name="endsAt"
						type="datetime-local"
						required={end}
						className={input}
					/>
				</label>
			)}
		</>
	);
	const actionTitle = (a: string) => a.replace(".", " · ");
	const home = (id: string | null) => {
		if (!id) return;
		return (
			homes.find((h) => h.id === id)?.name ?? "Property not in the register"
		);
	};
	const grantLabel = (g: (typeof permissions)[number]) =>
		[
			office(g.officeId) ?? account(g.userId),
			actionTitle(g.action),
			home(g.propertyId) ?? data.boxes.find((b) => b.id === g.mailboxId)?.title,
		]
			.filter(Boolean)
			.join(" · ");
	const found = finder(search);
	const listed = permissions
		.map((g) => ({ g, name: `${g.role} · ${grantLabel(g)}` }))
		.filter((item) => found(item.name));
	async function perform(value: Change) {
		if (busy) return;
		setBusy(true);
		setError("");
		try {
			const result = await updateAccess({ data: value });
			if (!result.ok) {
				setError(result.message ?? failed);
				if (result.shared && value.kind === "invite") setShared(true);
				if (result.shared && value.kind === "remind") setConfirm(value.userId);
				return;
			}
			const invitee =
				value.kind === "invite"
					? value.email
					: value.kind === "remind"
						? accounts.find((a) => a.id === value.userId)?.email
						: undefined;
			const held = invitee ? await heldAmong({ data: [invitee] }) : [];
			await router.invalidate();
			setRevision((n) => n + 1);
			setTermId("");
			setConfirm("");
			setInvited("");
			setShared(false);
			setError(
				value.kind === "invite" || value.kind === "remind"
					? `Invitation queued for delivery. ${willHold(held.length, 1)}`
					: "Access register updated.",
			);
		} catch {
			setError(failed);
		} finally {
			setBusy(false);
		}
	}
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = event.currentTarget;
		const values = {
			kind: form.dataset.kind,
			...Object.fromEntries(new FormData(form)),
		} as Record<string, string>;
		for (const key of Object.keys(values)) {
			if (!values[key]) delete values[key];
			else if (key === "startsAt" || key === "endsAt")
				values[key] = zonedInstant(values[key], zone);
		}
		const parsed = change.safeParse(
			values.kind === "mailbox"
				? { ...values, aliases: addresses(values.aliases ?? "") }
				: values.kind === "invite"
					? { ...values, actions: new FormData(form).getAll("actions") }
					: values,
		);
		if (!parsed.success) {
			setError("Check all required fields.");
			return;
		}
		const issue = parsed.data.kind === "grant" ? grantError(parsed.data) : null;
		if (issue) {
			setError(issue);
			return;
		}
		void perform(parsed.data);
	}
	function row(
		kind: "grant" | "term" | "delegate",
		item: Period & { id: string },
		name: string,
		canRevoke = true,
	) {
		return (
			<li
				key={item.id}
				className="flex flex-wrap items-center justify-between gap-2 border-t py-3 text-sm"
			>
				<div className="min-w-0 break-words">
					<p className="font-medium">{name}</p>
					<p className="text-xs text-muted-foreground">{period(item, dates)}</p>
				</div>
				{!item.revokedAt && canRevoke && (
					<button
						type="button"
						className="rounded-md border px-3 py-2 hover:bg-muted"
						disabled={busy}
						onClick={() =>
							confirm === item.id
								? void perform({ kind: "revoke", id: item.id, subject: kind })
								: setConfirm(item.id)
						}
					>
						{confirm === item.id ? "Confirm revocation" : "Revoke"}
					</button>
				)}
			</li>
		);
	}
	const source = appointments.find((t) => t.id === termId);
	const save = (name: string) => (
		<button
			type="submit"
			className={`${button} self-end justify-self-start`}
			disabled={busy}
		>
			{name}
		</button>
	);
	return (
		<section className="min-w-0 space-y-5">
			<header>
				<h1 className="text-3xl font-semibold tracking-tight">
					Offices and access
				</h1>
				<p className="mt-1 text-sm text-muted-foreground">
					Times are in the association&apos;s time zone, {zoneName}. Access
					starts at the given time and ends just before the end time.
				</p>
			</header>
			<output
				className="sticky top-2 z-10 block rounded-lg border bg-background p-3 text-sm empty:hidden"
				aria-live="polite"
			>
				{error}
			</output>
			<div className="grid min-w-0 gap-4" key={revision}>
				<form className={panel} data-kind="office" onSubmit={submit}>
					<h2 className={title}>Create a position</h2>
					<label className={label}>
						Title
						<input className={input} required name="title" maxLength={80} />
					</label>
					<label className={label}>
						Type
						<select className={input} name="type">
							<option value="officer">Officer</option>
							<option value="committee">Committee</option>
						</select>
					</label>
					{save("Add position")}
				</form>
				{positions.length > 0 && (
					<>
						<form className={panel} data-kind="term" onSubmit={submit}>
							<h2 className={title}>Appoint a person</h2>
							{position(positions)}
							{person}
							{time(true)}
							{save("Add term")}
						</form>
						<section className="rounded-xl border bg-card p-4">
							<h2 className={title}>Officer and committee register</h2>
							{positions.map((o) => {
								const terms = appointments.filter((t) => t.officeId === o.id);
								return (
									<section key={o.id} className="mt-4">
										<h3 className="break-words text-sm font-semibold">
											{o.title} · {o.kind}
											{terms.some((t) => t.active) ? "" : " · Vacant"}
										</h3>
										<ul>
											{terms.map((t) => row("term", t, account(t.userId)))}
										</ul>
									</section>
								);
							})}
						</section>
					</>
				)}
				<form
					className={panel}
					method="post"
					data-kind="invite"
					onSubmit={submit}
				>
					<h2 className={title}>Invite a person without a home</h2>
					<label className={label}>
						Name
						<input className={input} required name="name" maxLength={120} />
					</label>
					<label className={label}>
						Email address
						<input className={input} required name="email" type="email" />
					</label>
					<label className={label}>
						Invite as
						<select
							className={input}
							name="officeId"
							value={invited}
							onChange={(e) => setInvited(e.target.value)}
						>
							<option value="">Accountant</option>
							{positions.map((o) => (
								<option key={o.id} value={o.id}>
									{o.title}
								</option>
							))}
						</select>
					</label>
					{!invited && (
						<fieldset className={label}>
							<legend>May use</legend>
							{accountantActions.map((a) => (
								<label
									key={a}
									className="flex min-h-9 items-center gap-2 font-normal"
								>
									<input
										type="checkbox"
										name="actions"
										value={a}
										defaultChecked={a.endsWith(".view")}
									/>
									{accountantLabels[a] ?? actionTitle(a)}
								</label>
							))}
						</fieldset>
					)}
					{time(true)}
					<p className="text-sm sm:col-span-2">
						For a manager or an attorney, create a position first and grant it
						the actions they need.
					</p>
					{shared && <SharedCheck />}
					{save("Send invitation")}
				</form>
				{unused.length > 0 && (
					<section className="rounded-xl border bg-card p-4">
						<h2 className={title}>Not signed in yet</h2>
						<ul>
							{unused.map((a) => (
								<li
									key={a.id}
									className="flex flex-wrap items-center justify-between gap-2 border-t py-3 text-sm"
								>
									<span className="min-w-0 break-words">
										{a.name} · {a.email}
									</span>
									<button
										type="button"
										className="rounded-md border px-3 py-2 hover:bg-muted"
										disabled={busy}
										onClick={() =>
											perform({
												kind: "remind",
												userId: a.id,
												...(confirm === a.id && { shared: "on" }),
											})
										}
									>
										{confirm === a.id
											? "Confirm: send to a shared address"
											: "Send invitation again"}
									</button>
								</li>
							))}
						</ul>
					</section>
				)}
				<details className="rounded-xl border bg-card p-4">
					<summary className="cursor-pointer font-semibold">
						Shared addresses ({data.boxes.length})
					</summary>
					{data.boxes.map((b) => (
						<p key={b.id} className="my-3 break-all text-sm">
							{b.title} · {b.address}
							{b.aliases.length > 0 ? ` · ${b.aliases.join(", ")}` : ""}{" "}
							<button
								type="button"
								className="underline"
								onClick={() => navigator.clipboard.writeText(b.id)}
							>
								Copy mailbox ID
							</button>
						</p>
					))}
					<form
						className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2"
						data-kind="mailbox"
						onSubmit={submit}
					>
						<label className={label}>
							Mailbox name
							<input required name="title" className={input} />
						</label>
						<label className={label}>
							Audience
							<select name="category" className={input}>
								{categories.map((c) => (
									<option key={c}>{c}</option>
								))}
							</select>
						</label>
						<label className={label}>
							Primary address
							<input type="email" name="address" required className={input} />
						</label>
						<label className={label}>
							Aliases · comma separated
							<input name="aliases" className={input} />
						</label>
						<p className="text-sm sm:col-span-2">
							All aliases share exactly the same rights. Use separate mailboxes
							for restricted audiences. Add matching addresses at the mail host
							first.
						</p>
						{save("Create mailbox")}
					</form>
				</details>
				<form className={panel} data-kind="grant" onSubmit={submit}>
					<h2 className={title}>Grant one action</h2>
					<label className={label}>
						Role
						<select
							name="role"
							className={input}
							value={role}
							onChange={(e) => {
								const selected = e.target.value as Role;
								setRole(selected);
								setAction(
									actions.find(
										(a) => allowed(selected, a) && a !== "access.manage",
									) ?? "properties.view",
								);
							}}
						>
							{roles.map((r) => (
								<option value={r} key={r}>
									{r}
								</option>
							))}
						</select>
					</label>
					{isOffice ? position(available) : role !== "visitor" ? person : null}
					<label className={label}>
						Action
						<select
							value={action}
							onChange={(e) => setAction(e.target.value as Action)}
							name="action"
							className={input}
						>
							{actions
								.filter((a) => allowed(role, a))
								.map((a) => (
									<option value={a} key={a}>
										{actionTitle(a)}
									</option>
								))}
						</select>
					</label>
					{action.startsWith("mailbox.") && (
						<label className={label}>
							Mailbox
							<select
								required
								name="mailboxId"
								className={input}
								defaultValue=""
							>
								<option value="" disabled>
									Choose a mailbox
								</option>
								{data.boxes.map((b) => (
									<option key={b.id} value={b.id}>
										{b.title} · {b.address}
									</option>
								))}
							</select>
						</label>
					)}
					{(action.startsWith("properties.") || requiresProperty) && (
						<PropertyPicker
							homes={requiresProperty ? homes.filter((h) => h.active) : homes}
							required={requiresProperty}
						/>
					)}
					{time(role === "board", action === "access.manage")}
					{action === "access.manage" && (
						<p className="text-sm sm:col-span-2">
							This grants full administration. A successor can revoke your
							administration after accepting responsibility.
						</p>
					)}
					{save("Grant access")}
				</form>
				<StandardRights
					done={async () => {
						await router.invalidate();
					}}
				/>
				<section className="rounded-xl border bg-card p-4">
					<h2 className={title}>Action grants</h2>
					<label className={`${label} my-3 block`}>
						Find a person, office, address or action
						<input
							type="search"
							className={input}
							value={search}
							onChange={(e) => setSearch(e.target.value)}
						/>
					</label>
					<ul>
						{listed.map(({ g, name }) =>
							row(
								"grant",
								g,
								name,
								!(g.action === "access.manage" && g.userId === user.id),
							),
						)}
					</ul>
					{!listed.length && (
						<p className="text-sm text-muted-foreground">No matching grants.</p>
					)}
				</section>
				{appointments.length > 0 && (
					<form className={panel} data-kind="delegate" onSubmit={submit}>
						<h2 className={title}>Delegate one action temporarily</h2>
						<label className={label}>
							Source term
							<select
								name="termId"
								value={termId}
								onChange={(e) => setTermId(e.target.value)}
								required
								className={input}
							>
								<option disabled value="">
									Choose a term
								</option>
								{appointments
									.filter((t) => !t.revokedAt)
									.map((t) => (
										<option key={t.id} value={t.id}>
											{office(t.officeId)} · {account(t.userId)} ·{" "}
											{dates.format(t.startsAt)}
										</option>
									))}
							</select>
						</label>
						<label className={label}>
							Office grant
							<select
								name="grantId"
								required
								className={input}
								key={termId}
								defaultValue=""
							>
								<option disabled value="">
									Choose a grant
								</option>
								{permissions
									.filter(
										(g) => !g.revokedAt && g.officeId === source?.officeId,
									)
									.map((g) => (
										<option key={g.id} value={g.id}>
											{grantLabel(g)}
										</option>
									))}
							</select>
						</label>
						{person}
						{time(true)}
						<p className="text-sm sm:col-span-2">
							Choose a period inside the term and the grant. Revoking either
							ends the delegation.
						</p>
						{save("Delegate")}
					</form>
				)}
				{!!deputies.length && (
					<section className="rounded-xl border bg-card p-4">
						<h2 className={title}>Temporary delegates</h2>
						<ul>
							{deputies.map((d) => {
								const g = permissions.find((g) => g.id === d.grantId);
								const t = appointments.find((t) => t.id === d.termId);
								return row(
									"delegate",
									{ ...d, active: d.active && !!g?.active && !!t?.active },
									`${account(d.userId)} · ${g ? grantLabel(g) : "Inactive"}`,
								);
							})}
						</ul>
					</section>
				)}
			</div>
		</section>
	);
}
