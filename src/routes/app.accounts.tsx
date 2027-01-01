import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import {
	readAccounts,
	updateAccount,
} from "#/features/access/access.functions";
import type {
	AccountChange,
	AccountRow,
} from "#/features/access/accounts.server";
import { SharedCheck } from "#/features/access/shared";
import { zonedFormat } from "#/features/access/time";
import { confirmed } from "#/features/account/confirm";
import { button, input, secondary } from "#/features/account/security";
import { willHold } from "#/features/outbound/model";
import { heldAmong } from "#/features/outbound/outbound.functions";

export const Route = createFileRoute("/app/accounts")({
	loader: () => readAccounts(),
	gcTime: 0,
	preload: false,
	component: AccountsPage,
});
const label = "block min-w-0 text-sm font-medium";
const failed = "Could not save. Refresh and try again.";
const filters = {
	open: "Open accounts",
	attention: "Address to check",
	closed: "Closed accounts",
	all: "All accounts",
};
type Filter = keyof typeof filters;
const shown: Record<Filter, (a: AccountRow) => boolean> = {
	open: (a) => !a.closedAt,
	attention: (a) => a.warnings.length > 0,
	closed: (a) => !!a.closedAt,
	all: () => true,
};
const methods: Record<string, string> = {
	credential: "password",
	google: "Google",
	facebook: "Facebook",
};
type Panel = "close" | "reopen" | "address";

function AccountsPage() {
	const data = Route.useLoaderData();
	const router = useRouter();
	const [filter, setFilter] = useState<Filter>("open");
	const [search, setSearch] = useState("");
	const [open, setOpen] = useState<{ id: string; panel: Panel } | null>(null);
	const [sure, setSure] = useState("");
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const [shared, setShared] = useState(false);
	if (!data) return <p>Accounts unavailable.</p>;
	const dates = zonedFormat(data.zone);
	const words = search.toLowerCase().split(/\s+/).filter(Boolean);
	const rows = data.accounts.filter((a) => {
		const text = [a.name, a.address, ...a.people, ...a.holds]
			.join(" ")
			.toLowerCase();
		return shown[filter](a) && words.every((word) => text.includes(word));
	});
	async function save(change: AccountChange, done: string) {
		if (busy) return;
		setBusy(true);
		setMessage("");
		try {
			const result = await confirmed(() => updateAccount({ data: change }));
			if (!result.ok) {
				setMessage(result.message ?? failed);
				setShared(!!result.shared);
				return;
			}
			const held =
				change.action === "address"
					? await heldAmong({ data: [change.email] })
					: [];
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
	const toggle = (a: AccountRow, panel: Panel, text: string) => {
		const active = open?.id === a.id && open.panel === panel;
		return (
			<button
				type="button"
				className={secondary}
				aria-expanded={active}
				onClick={() => {
					setMessage("");
					setShared(false);
					setOpen(active ? null : { id: a.id, panel });
				}}
			>
				{active ? "Cancel" : text}
			</button>
		);
	};
	// A second press confirms, as elsewhere in the application.
	const twice = (key: string, text: string, work: () => void) => (
		<button
			type="button"
			className={secondary}
			disabled={busy}
			onClick={() => (sure === key ? work() : setSure(key))}
		>
			{sure === key ? `Confirm: ${text.toLowerCase()}` : text}
		</button>
	);
	return (
		<section className="min-w-0 space-y-5">
			<header>
				<h1 className="text-3xl font-semibold tracking-tight">Accounts</h1>
				<p className="mt-1 text-sm text-muted-foreground">
					Everybody who can sign in. Give or end rights under{" "}
					<Link to="/app/access" className="underline">
						Offices and access
					</Link>
					.
				</p>
			</header>
			<output
				aria-live="polite"
				className="sticky top-2 z-10 block rounded-lg border bg-background p-3 text-sm empty:hidden"
			>
				{message}
			</output>
			<div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
				<label className={label}>
					Find a name, address or office
					<input
						type="search"
						className={input}
						value={search}
						onChange={(e) => setSearch(e.target.value)}
					/>
				</label>
				<label className={label}>
					Show
					<select
						className={input}
						value={filter}
						onChange={(e) => setFilter(e.target.value as Filter)}
					>
						{(Object.keys(filters) as Filter[]).map((key) => (
							<option key={key} value={key}>
								{filters[key]} ({data.accounts.filter(shown[key]).length})
							</option>
						))}
					</select>
				</label>
			</div>
			<ul className="divide-y rounded-xl border bg-card">
				{rows.map((a) => (
					<li key={a.id} className="space-y-3 p-4 text-sm">
						<div className="grid min-w-0 gap-x-6 gap-y-2 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)]">
							<div className="min-w-0">
								<h2 className="break-words font-semibold">
									{a.name}
									{a.self && " (you)"}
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
										"Emailed link or code",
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
							</p>
						)}
						{a.self ? (
							<Link to="/app/security" className={secondary}>
								Account security
							</Link>
						) : (
							<div className="flex flex-wrap gap-x-4 gap-y-2">
								{a.closedAt ? (
									toggle(a, "reopen", "Reopen")
								) : (
									<>
										{toggle(a, "address", "Change address")}
										{a.sessions > 0 &&
											twice(`out ${a.id}`, "Sign out everywhere", () =>
												save(
													{ action: "sign out", userId: a.id },
													`${a.name} is signed out everywhere.`,
												),
											)}
										{toggle(a, "close", "Close account")}
									</>
								)}
							</div>
						)}
						{open?.id === a.id && (
							<Change
								key={open.panel}
								account={a}
								panel={open.panel}
								busy={busy}
								shared={shared}
								save={save}
							/>
						)}
					</li>
				))}
				{!rows.length && (
					<li className="p-4 text-sm text-muted-foreground">
						No matching accounts.
					</li>
				)}
			</ul>
		</section>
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
	busy,
	shared,
	save,
}: {
	account: AccountRow;
	panel: Panel;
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
			<div className="space-y-2 rounded-lg border p-3">
				<p>{name} still holds the following. End or reassign it first.</p>
				<ul className="list-disc pl-5">
					{holds.map((text) => (
						<li key={text} className="break-words">
							{text}
						</li>
					))}
				</ul>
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
			</div>
		);
	const { text, submit: action } = explained[panel];
	return (
		<form
			method="post"
			onSubmit={submit}
			className="max-w-xl space-y-3 rounded-lg border p-3"
		>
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
			<button type="submit" className={button} disabled={busy}>
				{action}
			</button>
		</form>
	);
}
