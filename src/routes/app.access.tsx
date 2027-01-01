import {
	createFileRoute,
	useLocation,
	useRouter,
} from "@tanstack/react-router";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { type Column, Listing } from "#/components/listing";
import { PageHeader, Section, useOldAnchors } from "#/components/section";
import { readAccess, updateAccess } from "#/features/access/access.functions";
import { GrantForm, roleNames } from "#/features/access/grant-form";
import {
	Holdings,
	holdings,
	live,
	type Register,
	scopeName,
} from "#/features/access/holdings";
import {
	accountantActions,
	type Change,
	change,
} from "#/features/access/permissions";
import { ApplyPreset, Presets } from "#/features/access/presets-view";
import {
	badge,
	Decisions,
	decisionsDue,
	Extend,
	Replaces,
} from "#/features/access/review";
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

const views = [
	"decisions",
	"offices",
	"rights",
	"presets",
	"addresses",
	"delegations",
] as const;
type View = (typeof views)[number];
export const Route = createFileRoute("/app/access")({
	loader: () => readAccess(),
	gcTime: 0,
	preload: false,
	component: AccessPage,
	staticData: { section: true },
	validateSearch: z.object({
		view: z.enum(views).optional().catch(undefined),
	}),
});
const panel = "grid min-w-0 gap-3 pt-3 sm:grid-cols-2";
const opener = "cursor-pointer font-semibold";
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
type Position = Register["positions"][number];
const positionId = (o: Position) => o.id;
function AccessPage() {
	const data = Route.useLoaderData();
	const due = data ? decisionsDue(data).count : 0;
	// What waits comes first. Otherwise who holds which office.
	const { view = due ? "decisions" : "offices" } = Route.useSearch();
	useOldAnchors("/app/access", view, { appoint: "offices" });
	return (
		<Section at={view} counts={{ decisions: due }} countLabel="decisions due">
			<Access view={view} />
		</Section>
	);
}
function Access({ view }: { view: View }) {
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
	const hash = useLocation({ select: (at) => at.hash });
	const columns = useMemo((): Column<Position>[] => {
		const terms = (o: Position) =>
			data?.appointments.filter((t) => t.officeId === o.id && t.active) ?? [];
		const holders = (o: Position) =>
			[
				...new Set(
					terms(o).map(
						(t) => data?.accounts.find((a) => a.id === t.userId)?.name ?? "",
					),
				),
			].join(", ");
		return [
			{ title: "Office", value: (o) => o.title, opens: true },
			{
				title: "Type",
				value: (o) => (o.kind === "committee" ? "Committee" : "Officer"),
				wide: true,
			},
			{ title: "Held by", value: (o) => holders(o) || "Vacant" },
			{
				title: "Expected end",
				value: (o) =>
					Math.min(
						...terms(o).map((t) => +(t.expectedEnd ?? Number.MAX_SAFE_INTEGER)),
						Number.MAX_SAFE_INTEGER,
					),
				show: (o) => {
					const ends = terms(o).flatMap((t) => t.expectedEnd ?? []);
					return ends.length
						? zonedFormat(zone).format(Math.min(...ends.map(Number)))
						: "";
				},
				wide: true,
			},
			{
				title: "Rights",
				value: (o) =>
					holdings(data?.permissions.filter((g) => g.officeId === o.id) ?? [])
						.length,
				amount: true,
				wide: true,
			},
		];
	}, [data, zone]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: what was said belongs to the part that was open
	useEffect(() => setError(""), [view]);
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
			<PageHeader
				detail={
					view !== "presets" &&
					view !== "addresses" && (
						<>
							Access lasts until somebody ends it. An expected end is a
							reminder. Only a right given with its own end stops by itself.
							Times are in your time zone, {zoneName}.{" "}
							{data.zone !== zone &&
								`The association uses ${data.zone.replaceAll("_", " ")}.`}
						</>
					)
				}
			/>
			<output
				className="sticky top-(--below-bar) z-10 block rounded-lg border bg-background p-3 text-sm empty:hidden"
				aria-live="polite"
			>
				{error}
			</output>
			{view === "offices" && (
				<Listing
					label="Officer and committee register"
					rows={positions}
					columns={columns}
					id={positionId}
					empty="No positions yet."
					detail={(o) => {
						const terms = appointments.filter((t) => t.officeId === o.id);
						return (
							<section key={o.id}>
								<h4 className="break-words text-sm font-semibold">
									{o.title} · {o.kind === "committee" ? "Committee" : "Officer"}
									{terms.some((t) => t.active) ? "" : " · Vacant"}
								</h4>
								<ul>{terms.map((t) => row("term", t, account(t.userId)))}</ul>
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
					}}
				/>
			)}
			<div className="grid min-w-0 gap-4" key={revision}>
				{view === "decisions" && (
					<Decisions
						data={data}
						dates={dates}
						zone={zone}
						busy={busy}
						perform={(value) => void perform(value)}
					/>
				)}
				{view === "offices" && (
					<>
						{positions.length > 0 && (
							<details id="appoint" open={hash === "appoint"}>
								<summary className={opener}>Appoint a person</summary>
								<form className={panel} data-kind="term" onSubmit={submit}>
									{position(positions)}
									{person}
									<StartsAt />
									<ExpectedEnd />
									<Replaces data={data} officeId={seat} key={seat} />
									{save("Add term")}
								</form>
							</details>
						)}
						<details>
							<summary className={opener}>Create a position</summary>
							<form className={panel} data-kind="office" onSubmit={submit}>
								<label className={label}>
									Title
									<input
										className={input}
										required
										name="title"
										maxLength={80}
									/>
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
						</details>
						<details>
							<summary className={opener}>
								Invite a person without a home
							</summary>
							<form
								className={panel}
								method="post"
								data-kind="invite"
								onSubmit={submit}
							>
								<label className={label}>
									Name
									<input
										className={input}
										required
										name="name"
										maxLength={120}
									/>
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
									For a manager or an attorney, create a position first and
									apply a preset to it or grant it rights.
								</p>
								{shared && <SharedCheck />}
								{save("Send invitation")}
							</form>
						</details>
						{unused.length > 0 && (
							<section className="surface">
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
					</>
				)}
				{view === "addresses" && (
					<>
						<p>{data.boxes.filter((b) => !b.retired).length} in use</p>
						<div>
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
						</div>
						<details>
							<summary className={opener}>Create a mailbox</summary>
							<form className={panel} data-kind="mailbox" onSubmit={submit}>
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
									<input
										type="email"
										name="address"
										required
										className={input}
									/>
								</label>
								<label className={label}>
									Aliases · comma separated
									<input name="aliases" className={input} />
								</label>
								<p className="text-sm sm:col-span-2">
									All aliases share exactly the same rights. Use separate
									mailboxes for restricted audiences. Add matching addresses at
									the mail host first.
								</p>
								{save("Create mailbox")}
							</form>
						</details>
					</>
				)}
				{view === "presets" && (
					<Presets
						data={data}
						done={async () => {
							await router.invalidate();
						}}
					/>
				)}
				{view === "rights" && (
					<>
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
						<section>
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
								<p className="text-sm text-muted-foreground">
									No matching grants.
								</p>
							)}
						</section>
					</>
				)}
				{view === "delegations" && (
					<>
						{appointments.length > 0 && (
							<details open={!deputies.length}>
								<summary className={opener}>
									Delegate one right temporarily
								</summary>
								<form className={panel} data-kind="delegate" onSubmit={submit}>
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
														!t.revokedAt &&
														!(t.endsAt && t.endsAt <= new Date()),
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
													(g) =>
														!g.revokedAt && g.officeId === source?.officeId,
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
										Choose a period after the start of the term and the grant.
										Ending either ends the delegation.
									</p>
									{save("Delegate")}
								</form>
							</details>
						)}
						{!!deputies.length && (
							<section className="surface">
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
						{!deputies.length && <p>No right is delegated.</p>}
					</>
				)}
			</div>
		</section>
	);
}
