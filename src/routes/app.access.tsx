import { createFileRoute, useRouter } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { readAccess, updateAccess } from "#/features/access/access.functions";
import { GrantForm, roleNames } from "#/features/access/grant-form";
import { Holdings, live, scopeName } from "#/features/access/holdings";
import {
	accountantActions,
	type Change,
	change,
} from "#/features/access/permissions";
import { ApplyPreset, Presets } from "#/features/access/presets-view";
import { badge, Decisions, Extend, Replaces } from "#/features/access/review";
import { byArea, rightName, rightWords } from "#/features/access/rights";
import { SharedCheck } from "#/features/access/shared";
import { StandardRights } from "#/features/access/standard-view";
import { zonedFormat, zonedInstant } from "#/features/access/time";
import {
	ExpectedEnd,
	StartsAt,
	StopsAt,
	useViewerZone,
} from "#/features/access/times";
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
	"Could not save. Check the dates, and that the term and the right still count.";
type Dated = {
	active: boolean;
	startsAt: Date;
	endsAt: Date | null;
	revokedAt: Date | null;
	expectedEnd?: Date | null;
	due?: boolean;
};
function period(row: Dated, dates: Intl.DateTimeFormat) {
	return [
		row.revokedAt
			? "Revoked"
			: row.active
				? "Active"
				: row.startsAt > new Date()
					? "Starts later"
					: row.endsAt && row.endsAt <= new Date()
						? "Ended"
						: "Inactive",
		`since ${dates.format(row.startsAt)}`,
		row.revokedAt
			? `ended ${dates.format(row.endsAt && row.endsAt < row.revokedAt ? row.endsAt : row.revokedAt)}`
			: row.endsAt
				? `${row.endsAt <= new Date() ? "ended" : "stops by itself"} ${dates.format(row.endsAt)}`
				: row.expectedEnd
					? `expected end ${dates.format(row.expectedEnd)}`
					: "no end date",
	].join(" · ");
}
function AccessPage() {
	const data = Route.useLoaderData();
	const { user } = Route.useRouteContext();
	const router = useRouter();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [revision, setRevision] = useState(0);
	const [termId, setTermId] = useState("");
	const [seat, setSeat] = useState("");
	const [confirm, setConfirm] = useState("");
	const [search, setSearch] = useState("");
	const [invited, setInvited] = useState("");
	const [shared, setShared] = useState(false);
	const [applying, setApplying] = useState("");
	const [ended, setEnded] = useState(false);
	const zone = useViewerZone(data?.zone ?? "UTC");
	if (!data) return <p>Access management unavailable.</p>;
	const { accounts, positions, appointments, permissions, deputies } = data;
	const dates = zonedFormat(zone);
	const zoneName = zone.replaceAll("_", " ");
	const unused = accounts.filter((a) => !a.verified && !a.closed);
	const account = (id: string | null) =>
		accounts.find((a) => a.id === id)?.name ?? "Visitor";
	const office = (id: string | null) =>
		positions.find((o) => o.id === id)?.title;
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
			<select
				className={input}
				name="officeId"
				required
				value={seat}
				onChange={(e) => setSeat(e.target.value)}
			>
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
	const grantLabel = (g: (typeof permissions)[number]) =>
		[
			office(g.officeId) ?? account(g.userId),
			rightName(g.action),
			scopeName(data, g),
		]
			.filter(Boolean)
			.join(" · ");
	const found = finder(search);
	const listed = permissions
		.filter((g) => ended || live(g))
		.map((g) => ({
			g,
			name: `${grantLabel(g)}${g.officeId ? "" : ` · ${roleNames[g.role] ?? g.role}`}`,
		}))
		.filter(({ g, name }) => found(name, rightWords(g.action)));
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
			setSeat("");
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
			else if (["startsAt", "endsAt", "expectedEnd"].includes(key))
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
		void perform(parsed.data);
	}
	function row(
		kind: "grant" | "term" | "delegate",
		item: Dated & { id: string },
		name: string,
		canRevoke = true,
	) {
		return (
			<li
				key={item.id}
				className="flex flex-wrap items-center justify-between gap-2 border-t py-3 text-sm"
			>
				<div className="min-w-0 break-words">
					<p className="font-medium">
						{name}{" "}
						{item.due && (
							<span className={badge}>
								{kind === "term" ? "Past its expected end" : "To review"}
							</span>
						)}
					</p>
					<p className="text-xs text-muted-foreground">{period(item, dates)}</p>
				</div>
				<div className="flex min-w-0 flex-wrap items-start justify-end gap-2">
					{kind === "term" && !item.revokedAt && !item.endsAt && !item.due && (
						<Extend
							termId={item.id}
							zone={zone}
							busy={busy}
							perform={(value) => void perform(value)}
						/>
					)}
					{!item.revokedAt &&
						!(item.endsAt && item.endsAt <= new Date()) &&
						canRevoke && (
							<button
								type="button"
								className="min-h-9 rounded-md border px-3 py-1.5 hover:bg-muted"
								disabled={busy}
								onClick={() =>
									confirm === item.id
										? void perform({
												kind: "revoke",
												id: item.id,
												subject: kind,
											})
										: setConfirm(item.id)
								}
							>
								{kind === "term"
									? confirm === item.id
										? "Confirm: end term now"
										: "End term"
									: confirm === item.id
										? "Confirm revocation"
										: "Revoke"}
							</button>
						)}
				</div>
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
					Access lasts until somebody ends it. An expected end is a reminder.
					Only a right given with its own end stops by itself. Times are in your
					time zone, {zoneName}.{" "}
					{data.zone !== zone &&
						`The association uses ${data.zone.replaceAll("_", " ")}.`}
				</p>
			</header>
			<output
				className="sticky top-2 z-10 block rounded-lg border bg-background p-3 text-sm empty:hidden"
				aria-live="polite"
			>
				{error}
			</output>
			<div className="grid min-w-0 gap-4" key={revision}>
				<Decisions
					data={data}
					dates={dates}
					zone={zone}
					busy={busy}
					perform={(value) => void perform(value)}
				/>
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
						<form
							className={panel}
							data-kind="term"
							id="appoint"
							onSubmit={submit}
						>
							<h2 className={title}>Appoint a person</h2>
							{position(positions)}
							{person}
							<StartsAt />
							<ExpectedEnd />
							<Replaces data={data} officeId={seat} key={seat} />
							{save("Add term")}
						</form>
						<section className="rounded-xl border bg-card p-4">
							<h2 className={title}>Officer and committee register</h2>
							{positions.map((o) => {
								const terms = appointments.filter((t) => t.officeId === o.id);
								return (
									<section key={o.id} className="mt-4">
										<h3 className="break-words text-sm font-semibold">
											{o.title} ·{" "}
											{o.kind === "committee" ? "Committee" : "Officer"}
											{terms.some((t) => t.active) ? "" : " · Vacant"}
										</h3>
										<ul>
											{terms.map((t) => row("term", t, account(t.userId)))}
										</ul>
										<Holdings data={data} officeId={o.id} dates={dates} />
										{applying === o.id ? (
											<ApplyPreset
												data={data}
												office={o}
												zone={zone}
												dates={dates}
												close={() => setApplying("")}
												done={async (message) => {
													await router.invalidate();
													setApplying("");
													setError(message);
												}}
											/>
										) : (
											<button
												type="button"
												className="mt-2 rounded-md border px-3 py-2 text-sm hover:bg-muted"
												onClick={() => setApplying(o.id)}
											>
												Apply a preset
											</button>
										)}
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
									{rightName(a)}
								</label>
							))}
						</fieldset>
					)}
					<StartsAt />
					{invited ? (
						<>
							<ExpectedEnd />
							<Replaces data={data} officeId={invited} key={invited} />
						</>
					) : (
						<StopsAt
							zone={zone}
							what="This access stops by itself"
							empty="Leave it empty and the access lasts until somebody ends it."
						/>
					)}
					<p className="text-sm sm:col-span-2">
						For a manager or an attorney, create a position first and apply a
						preset to it or grant it rights.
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
										className="min-h-9 rounded-md border px-3 py-1.5 hover:bg-muted"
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
						Shared addresses ({data.boxes.filter((b) => !b.retired).length})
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
							</button>{" "}
							{b.retired && "· Retired "}
							<button
								type="button"
								className="underline"
								disabled={busy}
								onClick={() => {
									if (
										b.retired ||
										window.confirm(
											`Retire ${b.title}? Nobody can choose it, send from it or sync it any more. Its messages stay readable. A mailbox that was never used is deleted.`,
										)
									)
										void perform({
											kind: b.retired ? "restore" : "retire",
											mailboxId: b.id,
										});
								}}
							>
								{b.retired ? "Restore" : "Retire"}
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
				<Presets
					data={data}
					done={async () => {
						await router.invalidate();
					}}
				/>
				<GrantForm
					data={data}
					zone={zone}
					dates={dates}
					busy={busy}
					save={(value) => void perform(value)}
					refuse={setError}
				/>
				<StandardRights
					done={async () => {
						await router.invalidate();
					}}
				/>
				<section className="rounded-xl border bg-card p-4">
					<h2 className={title}>All grants</h2>
					<label className={`${label} my-3 block`}>
						Find a person, office, address or right
						<input
							type="search"
							className={input}
							value={search}
							onChange={(e) => setSearch(e.target.value)}
						/>
					</label>
					<label className="mb-2 flex min-h-9 items-center gap-2 text-sm">
						<input
							type="checkbox"
							checked={ended}
							onChange={(e) => setEnded(e.target.checked)}
						/>
						Show revoked and ended grants
					</label>
					{byArea(listed, ({ g }) => g.action).map(({ area, rows }) => (
						<details key={area} className="border-t py-2" open={!!search}>
							<summary className="cursor-pointer text-sm font-medium">
								{area} · {rows.length}
							</summary>
							<ul>
								{rows.map(({ g, name }) =>
									row(
										"grant",
										g,
										name,
										!(g.action === "access.manage" && g.userId === user.id),
									),
								)}
							</ul>
						</details>
					))}
					{!listed.length && (
						<p className="text-sm text-muted-foreground">No matching grants.</p>
					)}
				</section>
				{appointments.length > 0 && (
					<form className={panel} data-kind="delegate" onSubmit={submit}>
						<h2 className={title}>Delegate one right temporarily</h2>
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
									.filter(
										(t) =>
											!t.revokedAt && !(t.endsAt && t.endsAt <= new Date()),
									)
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
						<StartsAt />
						<StopsAt zone={zone} required />
						<p className="text-sm sm:col-span-2">
							Choose a period after the start of the term and the grant. Ending
							either ends the delegation.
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
