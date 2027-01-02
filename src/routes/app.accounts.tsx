import { useQuery } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	useNavigate,
	useRouter,
} from "@tanstack/react-router";
import { type FormEvent, useMemo, useState } from "react";
import { z } from "zod";
import { Actions, Dialog, SaidContext } from "#/components/dialog";
import { type Column, Listing } from "#/components/listing";
import {
	Filter,
	PageHeader,
	Search,
	Section,
	Toolbar,
} from "#/components/section";
import {
	readAccounts,
	updateAccess,
	updateAccount,
} from "#/features/access/access.functions";
import type {
	AccountChange,
	AccountRow,
} from "#/features/access/accounts.server";
import { administratorRights, levelNames } from "#/features/access/levels";
import { badge } from "#/features/access/review";
import { rightName } from "#/features/access/rights";
import { SharedCheck } from "#/features/access/shared";
import { zonedFormat } from "#/features/access/time";
import { confirmed } from "#/features/account/confirm";
import { button, input, secondary } from "#/features/account/security";
import { codeMinutes } from "#/features/account/step-up";
import { willHold } from "#/features/outbound/model";
import { heldAmong } from "#/features/outbound/outbound.functions";
import { Bulk } from "#/features/personal/bulk";
import { kept, keptElsewhere } from "#/features/personal/model";
import { PersonalSettings } from "#/features/personal/settings";
import { InvitePeople } from "#/features/properties/invite-view";
import { pageIn, useOpenRecord } from "#/features/references/record";
import { button as plain } from "#/features/site/published";

const views = ["open", "invited", "closed", "all"] as const;
const levels = ["superusers", "administrators", "attention", "former"] as const;
export const Route = createFileRoute("/app/accounts")({
	loader: () => readAccounts(),
	gcTime: 0,
	preload: false,
	component: AccountsPage,
	staticData: { section: true },
	validateSearch: z.object({
		view: z
			.enum([...views, "people"])
			.optional()
			.catch(undefined),
		only: z.enum(levels).optional().catch(undefined),
	}),
});
const label = "block min-w-0 text-sm font-medium";
const failed = "Could not save. Refresh and try again.";
type View = (typeof views)[number];
type Level = (typeof levels)[number];
const titles: Record<View, string> = {
	open: "Open accounts",
	invited: "Invited, never signed in",
	closed: "Closed accounts",
	all: "All accounts",
};
const named: Record<Level, string> = {
	superusers: "Superuser",
	administrators: "Administrators",
	attention: "Address to check",
	former: "No current home",
};
const shown: Record<View | Level, (a: AccountRow) => boolean> = {
	open: (a) => !a.closedAt,
	invited: (a) => !a.verified && !a.closedAt,
	closed: (a) => !!a.closedAt,
	all: () => true,
	superusers: (a) => a.level === "superuser",
	administrators: (a) => a.level === "administrator",
	attention: (a) => a.warnings.length > 0,
	former: (a) => a.former,
};
const methods: Record<string, string> = {
	credential: "password",
	google: "Google",
	facebook: "Facebook",
};
type Panel = "close" | "reopen" | "address";
type Opened = Panel | "settings" | "help" | "level";
type Message = "invite" | "link" | "reset";
const id = (a: AccountRow) => a.id;

function AccountsPage() {
	const { only, ...asked } = Route.useSearch();
	const view =
		pageIn([...views, "people"], asked.view, useOpenRecord()) ?? "open";
	const data = Route.useLoaderData();
	const accounts = data?.accounts ?? [];
	return (
		<Section
			at={view}
			counts={Object.fromEntries(
				views.map((name) => [name, accounts.filter(shown[name]).length]),
			)}
			countLabel="accounts"
			without={data?.invites ? [] : ["people"]}
		>
			{view === "people" ? (
				<InvitePeople />
			) : (
				<Accounts view={view} only={only} />
			)}
		</Section>
	);
}
function Accounts({ view, only }: { view: View; only?: Level }) {
	const navigate = useNavigate();
	const data = Route.useLoaderData();
	const router = useRouter();
	const [search, setSearch] = useState("");
	const [open, setOpen] = useState<{
		id: string;
		panel: Opened;
		title: string;
	} | null>(null);
	const [picked, setPicked] = useState<string[]>([]);
	const [sure, setSure] = useState("");
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const [shared, setShared] = useState(false);
	const zone = data?.zone;
	const dates = useMemo(() => zonedFormat(zone ?? "UTC"), [zone]);
	const columns = useMemo(
		(): Column<AccountRow>[] => [
			{
				title: "Name",
				value: (a) => a.name.toLowerCase(),
				show: (a) => (a.self ? `${a.name} (you)` : a.name),
				opens: true,
			},
			{ title: "Address", value: (a) => a.address, wide: true },
			{
				title: "Level",
				value: (a) => (a.level ? levelNames[a.level] : ""),
				show: (a) =>
					a.level && <span className={badge}>{levelNames[a.level]}</span>,
				wide: true,
			},
			{
				title: "Holds",
				value: (a) => a.holds.join(", "),
				show: (a) =>
					a.holds.length > 2
						? `${a.holds.slice(0, 2).join(", ")} and ${a.holds.length - 2} more`
						: a.holds.join(", "),
				wide: true,
			},
			{
				title: "Last sign-in",
				value: (a) => a.lastSignInAt?.getTime() ?? 0,
				show: (a) =>
					a.lastSignInAt
						? dates.format(a.lastSignInAt)
						: a.verified
							? "Not recorded"
							: "Never",
				wide: true,
			},
		],
		[dates],
	);
	if (!data) return <p>Accounts unavailable.</p>;
	const words = search.toLowerCase().split(/\s+/).filter(Boolean);
	const rows = data.accounts.filter((a) => {
		const text = [a.name, a.address, ...a.people, ...a.holds]
			.join(" ")
			.toLowerCase();
		return (
			shown[view](a) &&
			(!only || shown[only](a)) &&
			words.every((word) => text.includes(word))
		);
	});
	const listed = data.accounts.filter(shown[view]);
	const former = data.accounts.filter(shown.former).length;
	const save = (change: AccountChange, done: string) =>
		run(
			() => confirmed(() => updateAccount({ data: change })),
			done,
			change.action === "address" ? change.email : undefined,
		);
	const setLevel = (a: AccountRow, administrator: boolean) =>
		run(
			() =>
				updateAccess({
					data: { kind: "level", userId: a.id, administrator },
				}),
			administrator
				? `${a.name} is an Administrator now.`
				: `${a.name} is no longer an Administrator.`,
		);
	async function run(
		work: () => Promise<{ ok: boolean; message?: string; shared?: boolean }>,
		done: string,
		to?: string,
	) {
		if (busy) return;
		setBusy(true);
		setMessage("");
		try {
			const result = await work();
			if (!result.ok) {
				setMessage(result.message ?? failed);
				setShared(!!result.shared);
				return;
			}
			const held = to ? await heldAmong({ data: [to] }) : [];
			setMessage([done, willHold(held.length, 1)].filter(Boolean).join(" "));
			setOpen(null);
			setSure("");
			await router.invalidate();
		} catch {
			setMessage(failed);
		} finally {
			setBusy(false);
		}
	}
	// Nobody is chosen whom the filter hides, and nobody changes themselves here.
	const choosable = (a: AccountRow) => !a.self && !a.closedAt && a.can.settings;
	const offered = rows.filter(choosable).map(id);
	const chosen = picked.filter((one) => offered.includes(one));
	const asks = (a: AccountRow, panel: Opened, text: string) => (
		<button
			type="button"
			className={plain}
			aria-haspopup="dialog"
			onClick={() => {
				setMessage("");
				setShared(false);
				setOpen({ id: a.id, panel, title: `${text}: ${a.name}` });
			}}
		>
			{text}
		</button>
	);
	// A second press confirms, as elsewhere in the application.
	const twice = (key: string, text: string, work: () => void) => (
		<button
			type="button"
			className={plain}
			disabled={busy}
			onClick={() => (sure === key ? work() : setSure(key))}
		>
			{sure === key ? `Confirm: ${text.toLowerCase()}` : text}
		</button>
	);
	return (
		<SaidContext value={message}>
			<section className="min-w-0 space-y-5">
				<PageHeader
					title={titles[view]}
					hint={
						data.superuser
							? "Give or end rights under Offices and access."
							: "You help people with their accounts. A superuser gives and ends rights."
					}
				/>
				{data.superuser && data.superusers > 1 && (
					<p className="border-l-4 border-destructive pl-3 text-sm">
						{data.superusers} accounts are superuser. Each can change
						everything, the access of the others included. Keep one, and make
						the others Administrators.{" "}
						<Link
							to="/app/accounts"
							search={{ view: "open", only: "superusers" }}
							className="underline"
						>
							Show them
						</Link>
					</p>
				)}
				{former > 0 && only !== "former" && (
					<p className="border-l-4 border-primary pl-3 text-sm">
						{former === 1
							? "1 open account belongs to somebody"
							: `${former} open accounts belong to people`}{" "}
						without a current home. Close what is not needed any more.{" "}
						<Link
							to="/app/accounts"
							search={{ view: "open", only: "former" }}
							className="underline"
						>
							Show {former === 1 ? "it" : "them"}
						</Link>
					</p>
				)}
				<output
					aria-live="polite"
					className="sticky top-(--below-bar) z-10 block border-l-4 border-primary bg-background px-3 py-1.5 text-sm empty:hidden"
				>
					{message}
				</output>
				<Toolbar label="Accounts">
					<Search
						label="Name, address or office"
						value={search}
						onChange={setSearch}
					/>
					<Filter
						label="Show"
						value={only ?? ""}
						choices={[
							{ id: "" as const, label: "All", count: listed.length },
							...levels.map((key) => ({
								id: key,
								label: named[key],
								count: listed.filter(shown[key]).length,
							})),
						]}
						onChange={(key) =>
							void navigate({
								to: "/app/accounts",
								search: { view, only: key || undefined },
							})
						}
					/>
					{offered.length > 0 && (
						<label className="text-sm">
							<input
								type="checkbox"
								checked={chosen.length === offered.length}
								onChange={(e) => setPicked(e.target.checked ? offered : [])}
							/>{" "}
							Choose everybody listed except yourself
						</label>
					)}
				</Toolbar>
				<Bulk
					userIds={chosen}
					signers={rows.filter((a) => a.signs).map(id)}
					done={() => router.invalidate()}
				/>
				<Listing
					label="Accounts"
					rows={rows}
					all={data.accounts}
					columns={columns}
					id={id}
					empty="No matching accounts."
					pick={{
						ids: chosen,
						change: setPicked,
						can: choosable,
						name: (a) => a.name,
					}}
					detail={(a) => (
						<article className="space-y-3 text-sm">
							<div className="grid min-w-0 gap-x-6 gap-y-2 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)]">
								<div className="min-w-0">
									<h2 className="break-words font-semibold">
										{a.name}
										{a.self && " (you)"}{" "}
										{a.level && (
											<span className={badge}>{levelNames[a.level]}</span>
										)}
									</h2>
									<p className="break-all">{a.address}</p>
									<p className="break-words text-muted-foreground">
										{a.people.length
											? `On the roster as ${a.people.join(", ")}`
											: a.namesakes.length
												? `Same address as ${a.namesakes.join(", ")} on the roster, not approved for a home`
												: "Not tied to anybody on the roster"}
									</p>
								</div>
								<div className="min-w-0 break-words">
									{a.holds.length ? (
										<ul aria-label="Holds">
											{a.holds.map((text) => (
												<li key={text}>{text}</li>
											))}
										</ul>
									) : (
										<p className="text-muted-foreground">No office or access</p>
									)}
								</div>
								<div className="min-w-0 break-words">
									<p>
										{a.lastSignInAt
											? `Last sign-in ${dates.format(a.lastSignInAt)}`
											: a.verified
												? "Last sign-in not recorded"
												: "Never signed in"}
									</p>
									<p>
										{[
											"Emailed message",
											...a.methods.map((id) => methods[id] ?? id),
											...(a.authenticator ? ["authenticator"] : []),
										].join(", ")}
									</p>
									{!a.closedAt && (
										<p>
											{a.sessions === 1
												? "1 open session"
												: `${a.sessions} open sessions`}
										</p>
									)}
								</div>
							</div>
							{a.closedAt && (
								<p className="break-words border-l-4 border-l-destructive pl-3">
									<strong>Closed {dates.format(a.closedAt)}.</strong>{" "}
									{a.closedReason}
								</p>
							)}
							{a.former && (
								<p className="border-l-4 border-l-primary pl-3">
									<strong>No current home.</strong> The account stays open until
									somebody closes it.
								</p>
							)}
							{a.warnings.length > 0 && (
								<div className="border-l-4 border-l-primary pl-3">
									<strong>Check who reads this address</strong>
									<ul>
										{a.warnings.map((text) => (
											<li key={text} className="break-words">
												{text}
											</li>
										))}
									</ul>
								</div>
							)}
							{a.pending && (
								<p className="flex flex-wrap items-center gap-x-4 gap-y-1">
									<span className="min-w-0 break-words">
										Waiting for {a.pending} to confirm the change of address
									</span>
									{a.can.address && !a.self && (
										<button
											type="button"
											className={secondary}
											disabled={busy}
											onClick={() =>
												save(
													{ action: "cancel address", userId: a.id },
													"The change of address is cancelled.",
												)
											}
										>
											Cancel the change
										</button>
									)}
								</p>
							)}
							{a.self ? (
								<Link to="/app/security" className={secondary}>
									Your account
								</Link>
							) : (
								<div className="flex flex-wrap gap-2">
									{a.closedAt ? (
										a.can.close && asks(a, "reopen", "Reopen")
									) : (
										<>
											{a.can.settings && asks(a, "settings", "Settings")}
											{(a.can.reset || a.can.invite) &&
												asks(a, "help", "Help to sign in")}
											{a.can.address && asks(a, "address", "Change address")}
											{a.can.sessions &&
												a.sessions > 0 &&
												twice(`out ${a.id}`, "Sign out everywhere", () =>
													save(
														{ action: "sign out", userId: a.id },
														`${a.name} is signed out everywhere.`,
													),
												)}
											{a.can.close && asks(a, "close", "Close account")}
											{data.superuser &&
												(a.level === "administrator"
													? twice(
															`level ${a.id}`,
															"End the Administrator level",
															() => setLevel(a, false),
														)
													: !a.level && asks(a, "level", "Make Administrator"))}
										</>
									)}
									{!data.superuser && a.level && (
										<p className="basis-full text-muted-foreground">
											{a.level === "superuser"
												? "Only a superuser can help with the account of a superuser."
												: "Only a superuser can help another Administrator to sign in."}
										</p>
									)}
								</div>
							)}
							{open?.id === a.id && (
								<Dialog
									title={open.title}
									wide={open.panel === "settings"}
									close={() => setOpen(null)}
								>
									{open.panel === "settings" ? (
										<Managed account={a} superuser={data.superuser} />
									) : open.panel === "help" ? (
										<HelpSignIn
											account={a}
											superuser={data.superuser}
											busy={busy}
											shared={shared}
											send={(action, done, confirmed) =>
												save(
													{
														action,
														userId: a.id,
														...(confirmed && { shared: "on" }),
													},
													done,
												)
											}
										/>
									) : open.panel === "level" ? (
										<div className="space-y-3">
											<p>{a.name} can then do this for other people:</p>
											<ul className="list-disc pl-5">
												{administratorRights.map((right) => (
													<li key={right}>{rightName(right)}</li>
												))}
											</ul>
											<p>
												Not for a superuser, and no right in mail, money or
												access. It lasts until you end it.
												{!a.authenticator &&
													` ${a.name} sets up an authenticator app at the next sign-in.`}
											</p>
											<Actions>
												<button
													type="button"
													className={button}
													disabled={busy}
													onClick={() => setLevel(a, true)}
												>
													Make Administrator
												</button>
											</Actions>
										</div>
									) : (
										<Change
											key={open.panel}
											account={a}
											panel={open.panel}
											superuser={data.superuser}
											busy={busy}
											shared={shared}
											save={save}
										/>
									)}
								</Dialog>
							)}
						</article>
					)}
				/>
			</section>
		</SaidContext>
	);
}

/** What a person sees under Account security, for an administrator to fill in. */
function Managed({
	account,
	superuser,
}: {
	account: AccountRow;
	superuser: boolean;
}) {
	const { id, name } = account;
	return (
		<div className="min-w-0 space-y-6">
			<p>
				{name} sees in the account history what you change, and can change it
				back.
			</p>
			<PersonalSettings userId={id} />
			<section className="space-y-3 border-t pt-5">
				<h2 className="text-base font-medium">What only {name} can set</h2>
				<dl className="space-y-2">
					{[...Object.values(kept), ...keptElsewhere].map(({ title, why }) => (
						<div key={title}>
							<dt className="font-medium">{title}</dt>
							<dd className="text-muted-foreground">{why}</dd>
						</div>
					))}
				</dl>
			</section>
			<section className="space-y-2 border-t pt-5">
				<h2 className="text-base font-medium">Trouble signing in</h2>
				<ul className="list-disc space-y-1 pl-5">
					<li>
						Never signed in, or a forgotten password: the button “Help to sign
						in”.
					</li>
					<li>
						Lost authenticator and recovery codes:{" "}
						<LostFactor superuser={superuser} />
					</li>
					<li>
						A lost or stolen device: the button “Sign out everywhere” ends every
						session.
					</li>
				</ul>
			</section>
		</div>
	);
}

function LostFactor({ superuser }: { superuser: boolean }) {
	return superuser ? (
		<>
			start the recovery under{" "}
			<Link
				to="/app/security"
				search={{ view: "sign-in" }}
				className="underline"
			>
				Account security
			</Link>
			. It is there for whoever holds the right “{rightName("account.recover")}”
			in their own name.
		</>
	) : (
		<>ask the superuser. An Administrator cannot reset them.</>
	);
}

const messages: Record<Message, { button: string; does: string }> = {
	invite: {
		button: "Send the invitation again",
		does: "How to sign in for the first time.",
	},
	link: {
		button: "Send a sign-in message",
		does: `A code and a link that sign in once, without a password. Works for ${codeMinutes} minutes.`,
	},
	reset: {
		button: "Send a message to choose a password",
		does: "A link to choose a new password. Works for 30 minutes.",
	},
};
/** Sends the person a message. What it holds is never shown here. */
function HelpSignIn({
	account,
	superuser,
	busy,
	shared,
	send,
}: {
	account: AccountRow;
	superuser: boolean;
	busy: boolean;
	shared: boolean;
	send: (action: Message, done: string, shared: boolean) => void;
}) {
	const { address, name, verified, authenticator } = account;
	const [both, setBoth] = useState(false);
	const held = useQuery({
		queryKey: ["held-among", address],
		queryFn: () => heldAmong({ data: [address] }),
		gcTime: 0,
		retry: false,
	});
	const offered: Message[] = verified ? ["link", "reset"] : ["invite"];
	return (
		<div className="space-y-3">
			<p className="break-words">
				The message goes to {address} and nowhere else. You do not see what is
				in it.
			</p>
			{!!held.data?.length && (
				<p
					role="status"
					className="border-l-4 border-l-destructive pl-3 font-medium"
				>
					{verified
						? "Mail is limited to allowed addresses, and this one is not among them. The message would never arrive, because a message to sign in with is not kept."
						: willHold(1, 1)}{" "}
					{superuser ? (
						<Link to="/app/settings" className="underline">
							Change the limit under Settings
						</Link>
					) : (
						"Ask a superuser to allow the address."
					)}
				</p>
			)}
			{shared && (
				<label className="block">
					<input
						type="checkbox"
						checked={both}
						onChange={(e) => setBoth(e.target.checked)}
					/>{" "}
					Everybody who reads {address} may sign in to this account
				</label>
			)}
			<ul className="space-y-3">
				{offered.map((action) => (
					<li key={action}>
						<button
							type="button"
							className={button}
							disabled={busy || (shared && !both)}
							onClick={() =>
								send(
									action,
									held.data?.length
										? `Asked for. Mail is limited, so the message to ${address} is held.`
										: `The message to ${name} is on its way to ${address}.`,
									both,
								)
							}
						>
							{messages[action].button}
						</button>
						<p className="mt-1 text-muted-foreground">
							{messages[action].does}
						</p>
					</li>
				))}
			</ul>
			{authenticator && (
				<p>
					{name} still needs the authenticator app or a recovery code after
					that. If both are lost: <LostFactor superuser={superuser} />
				</p>
			)}
		</div>
	);
}

const explained: Record<Panel, { text: string; submit: string }> = {
	close: {
		text: "All sessions end and no way to sign in works until you reopen the account. Everything this person recorded, voted or held before stays as it is.",
		submit: "Close account",
	},
	reopen: {
		text: "Sign-in works again as before. Offices, access and matters do not come back. Give them again if they are still right.",
		submit: "Reopen account",
	},
	address: {
		text: "Nothing changes until somebody opens the link sent to the new address. Then the old address gets a notice and every session ends. Whoever reads the new address can sign in, so check it with the person first.",
		submit: "Send the confirmation",
	},
};
function Change({
	account,
	panel,
	superuser,
	busy,
	shared,
	save,
}: {
	account: AccountRow;
	panel: Panel;
	superuser: boolean;
	busy: boolean;
	shared: boolean;
	save: (change: AccountChange, done: string) => Promise<void>;
}) {
	const { id: userId, name, holds } = account;
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const reason = String(form.get("reason") ?? "");
		const email = String(form.get("email") ?? "").trim();
		if (panel === "address")
			void save(
				{
					action: panel,
					userId,
					email,
					reason,
					...(form.has("shared") && { shared: "on" }),
				},
				`Confirmation queued for ${email}.`,
			);
		else
			void save(
				{ action: panel, userId, reason },
				panel === "close"
					? `The account of ${name} is closed.`
					: `The account of ${name} is open again.`,
			);
	}
	if (panel === "close" && holds.length)
		return (
			<div className="space-y-2">
				<p>{name} still holds the following. End or reassign it first.</p>
				<ul className="list-disc pl-5">
					{holds.map((text) => (
						<li key={text} className="break-words">
							{text}
						</li>
					))}
				</ul>
				{superuser ? (
					<p>
						Offices and personal access are under{" "}
						<Link to="/app/access" className="underline">
							Offices and access
						</Link>
						, homes under{" "}
						<Link to="/app/properties" className="underline">
							Properties
						</Link>
						, matters under{" "}
						<Link to="/app/matters" className="underline">
							Matters
						</Link>
						.
					</p>
				) : (
					<p>
						A superuser ends offices and personal access. Whoever manages homes
						ends the access to a home.
					</p>
				)}
			</div>
		);
	const { text, submit: action } = explained[panel];
	return (
		<form method="post" onSubmit={submit} className="space-y-3">
			<p>{text}</p>
			{panel === "address" && (
				<label className={label}>
					New email address
					<input
						className={input}
						type="email"
						name="email"
						required
						maxLength={254}
						autoComplete="off"
					/>
				</label>
			)}
			<label className={label}>
				Reason, kept in the audit record
				<input
					className={input}
					name="reason"
					required
					minLength={5}
					maxLength={500}
					autoComplete="off"
				/>
			</label>
			{panel === "address" && shared && <SharedCheck />}
			<Actions>
				<button type="submit" className={button} disabled={busy}>
					{action}
				</button>
			</Actions>
		</form>
	);
}
