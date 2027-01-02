import { createFileRoute, useRouter } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useState } from "react";
import { Actions, Dialog, SaidContext } from "#/components/dialog";
import { PageHeader, Section } from "#/components/section";
import {
	changeAccount,
	getAccountSettings,
} from "#/features/account/account.functions";
import { confirmed } from "#/features/account/confirm";
import { RecoveryPanel } from "#/features/account/recovery";
import { readRecovery } from "#/features/account/recovery.functions";
import {
	AuthenticatorKey,
	button,
	input,
	ProviderButton,
	RecoveryCodes,
	secondary,
} from "#/features/account/security";
import { type Kept, kept, type Setting } from "#/features/personal/model";
import { PersonalSettings } from "#/features/personal/settings";
import { CommunicationSetting } from "#/features/properties/communication-view";
import { button as plain } from "#/features/site/published";
import { authClient } from "#/lib/auth-client";

const views = [
	"sign-in",
	"devices",
	"name",
	"notices",
	"inbox",
	"history",
] as const;
type View = (typeof views)[number];
// What of the personal settings stands where.
const personal: Record<View, (Setting | "history")[]> = {
	"sign-in": ["actingAs"],
	devices: [],
	name: ["name", "signature"],
	notices: ["notices"],
	inbox: ["inbox"],
	history: ["history"],
};
export const Route = createFileRoute("/app/security")({
	staticData: { section: true },
	validateSearch: (
		search: Record<string, unknown>,
	): { error?: string; view?: View } => ({
		error: search.error ? "link" : undefined,
		view: views.find((view) => view === search.view),
	}),
	loader: async () => ({
		...(await getAccountSettings()),
		recovery: await readRecovery(),
	}),
	gcTime: 0,
	preload: false,
	component: Security,
});
const names = { google: "Google", facebook: "Facebook" };
const label = "block text-sm font-medium";
const failed = "Could not save. Refresh and try again.";
const times = new Intl.DateTimeFormat("en-US", {
	dateStyle: "medium",
	timeStyle: "short",
});
// Enough to tell a phone from a laptop.
function device(agent: string | null) {
	const find = (list: [RegExp, string][]) =>
		list.find(([pattern]) => pattern.test(agent ?? ""))?.[1];
	const browser = find([
		[/Edg/, "Edge"],
		[/OPR/, "Opera"],
		[/Firefox|FxiOS/, "Firefox"],
		[/Chrome|CriOS/, "Chrome"],
		[/Safari/, "Safari"],
	]);
	const system = find([
		[/iPhone/, "iPhone"],
		[/iPad/, "iPad"],
		[/Android/, "Android"],
		[/Windows/, "Windows"],
		[/Mac OS/, "Mac"],
		[/CrOS/, "Chromebook"],
		[/Linux/, "Linux"],
	]);
	return [browser, system].filter(Boolean).join(" on ") || "Unknown device";
}
type Change = Parameters<typeof changeAccount>[0]["data"];
type Panel =
	| "email"
	| "address code"
	| "password"
	| "set up"
	| "replace"
	| "scan"
	| "codes";

const steps: Record<Panel, string> = {
	email: "Change email address",
	"address code": "Confirm the new address",
	password: "Password",
	"set up": "Set up an authenticator",
	replace: "Replace authenticator",
	scan: "Scan the code",
	codes: "Replace recovery codes",
};
function Security() {
	const { view = "sign-in" } = Route.useSearch();
	return (
		<Section at={view}>
			<Account view={view} />
		</Section>
	);
}
function Account({ view }: { view: View }) {
	const data = Route.useLoaderData();
	const { error } = Route.useSearch();
	const router = useRouter();
	const [open, setOpen] = useState<Panel | null>(null);
	const [message, setMessage] = useState(
		error ? "Could not link this account. Use one with the same email." : "",
	);
	const [busy, setBusy] = useState(false);
	const [sure, setSure] = useState("");
	const [address, setAddress] = useState("");
	const [proof, setProof] = useState<"authenticator" | "recovery">(
		"authenticator",
	);
	const [uri, setUri] = useState("");
	const [codes, setCodes] = useState<string[]>([]);

	/** Work returns a refusal to show, or nothing once it is done. */
	async function run(work: () => Promise<string | undefined>, done = "") {
		if (busy) return;
		setBusy(true);
		setMessage("");
		try {
			const refusal = await work();
			setMessage(refusal ?? done);
			if (!refusal) {
				setSure("");
				await router.invalidate();
			}
		} catch {
			setMessage(failed);
		} finally {
			setBusy(false);
		}
	}
	async function save(change: Change) {
		const result = await confirmed(() => changeAccount({ data: change }));
		return result.ok ? undefined : (result.message ?? failed);
	}
	const form =
		(work: (values: (name: string) => string) => void) =>
		(event: FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			const values = new FormData(event.currentTarget);
			work((name) => String(values.get(name) ?? ""));
		};
	function show(panel: Panel | null) {
		setMessage("");
		setUri("");
		setCodes([]);
		setOpen(panel);
	}
	const toggle = (panel: Panel, text: string) => (
		<button
			type="button"
			className={plain}
			aria-haspopup="dialog"
			onClick={() => show(panel)}
		>
			{text}
		</button>
	);
	// A second press confirms, as elsewhere in the application.
	const remove = (id: string, text: string, change: Change, done: string) => (
		<button
			type="button"
			className={plain}
			disabled={busy}
			onClick={() =>
				sure === id ? run(() => save(change), done) : setSure(id)
			}
		>
			{sure === id ? `Confirm: ${text.toLowerCase()}` : text}
		</button>
	);
	const passwordField = (
		<label className={label}>
			Current password
			<input
				className={input}
				type="password"
				name="password"
				required
				maxLength={128}
				autoComplete="current-password"
			/>
		</label>
	);
	const codeField = (text: string, digits = true) => (
		<label className={label}>
			{text}
			<input
				className={input}
				name="code"
				required
				autoComplete="one-time-code"
				inputMode={digits ? "numeric" : "text"}
				pattern={digits ? "\\s*[0-9]{6}\\s*" : undefined}
			/>
		</label>
	);
	const submit = (text: string) => (
		<Actions>
			<button type="submit" className={button} disabled={busy}>
				{text}
			</button>
		</Actions>
	);

	return (
		<SaidContext value={message}>
			<section className="max-w-3xl space-y-6">
				<PageHeader />
				<output
					aria-live="polite"
					className="sticky top-(--below-bar) z-10 block border-l-4 border-primary bg-background px-3 py-1.5 text-sm empty:hidden"
				>
					{message}
				</output>
				{open && (
					<Dialog title={steps[open]} close={() => show(null)}>
						{open === "email" && (
							<form
								className="space-y-3"
								onSubmit={form((value) =>
									run(async () => {
										const newEmail = value("email").trim();
										const { error } = await confirmed(() =>
											authClient.emailOtp.requestEmailChange({ newEmail }),
										);
										if (error) return error.message ?? failed;
										setAddress(newEmail);
										setOpen("address code");
									}),
								)}
							>
								<label className={label}>
									New email address
									<input
										className={input}
										type="email"
										name="email"
										required
										autoComplete="email"
									/>
								</label>
								{submit("Send a code to it")}
							</form>
						)}
						{open === "address code" && (
							<form
								className="space-y-3"
								onSubmit={form((value) =>
									run(async () => {
										const { error } = await confirmed(() =>
											authClient.emailOtp.changeEmail({
												newEmail: address,
												otp: value("code").trim(),
											}),
										);
										if (error) return "Check the code and try again.";
										setOpen(null);
									}, "Your email address is changed. Other devices are signed out."),
								)}
							>
								<p className="break-words text-sm">
									If {address} can be used, a code is on its way to it.
								</p>
								{codeField("Six-digit code")}
								{submit("Change email address")}
							</form>
						)}
						{open === "password" && (
							<form
								className="space-y-3"
								onSubmit={form((value) =>
									run(async () => {
										if (value("new") !== value("repeat"))
											return "Passwords must match.";
										const refusal = await save({
											action: "password",
											password: value("new"),
										});
										if (!refusal) setOpen(null);
										return refusal;
									}, "Your password is saved. Other devices are signed out."),
								)}
							>
								<input
									type="email"
									autoComplete="username"
									value={data.email}
									readOnly
									hidden
								/>
								{(["new", "repeat"] as const).map((name) => (
									<label key={name} className={label}>
										{name === "new"
											? "New password · at least 12 characters"
											: "Repeat the new password"}
										<input
											className={input}
											type="password"
											name={name}
											required
											minLength={12}
											maxLength={128}
											autoComplete="new-password"
										/>
									</label>
								))}
								{submit("Save password")}
							</form>
						)}
						{open === "set up" && (
							<form
								className="space-y-3"
								onSubmit={form((value) =>
									run(async () => {
										const password = value("password") || undefined;
										const { data: started, error } = await confirmed(() =>
											authClient.twoFactor.enable({ password }),
										);
										if (error || started?.method !== "totp")
											return data.password
												? "Check your password and try again."
												: failed;
										setUri(started.totpURI);
										setCodes(started.backupCodes);
										setOpen("scan");
									}),
								)}
							>
								{data.password && passwordField}
								{submit("Show the QR code")}
							</form>
						)}
						{open === "replace" && (
							<form
								className="space-y-3"
								onSubmit={form((value) =>
									run(async () => {
										const result = await confirmed(() =>
											changeAccount({
												data: {
													action: "replace authenticator",
													proof: { kind: proof, code: value("code") },
												},
											}),
										);
										if (!result.ok || !result.uri)
											return result.message ?? failed;
										setUri(result.uri);
										setOpen("scan");
									}),
								)}
							>
								<label className={label}>
									Confirm with
									<select
										className={input}
										value={proof}
										onChange={(e) => setProof(e.target.value as typeof proof)}
									>
										<option value="authenticator">
											My current authenticator
										</option>
										<option value="recovery">A recovery code</option>
									</select>
								</label>
								{codeField(
									proof === "recovery"
										? "Recovery code"
										: "Six-digit authenticator code",
									proof !== "recovery",
								)}
								{submit("Show the new QR code")}
							</form>
						)}
						{open === "scan" && (
							<form
								className="space-y-4 text-sm"
								onSubmit={form((value) =>
									run(async () => {
										const code = value("code").trim();
										if (codes.length) {
											const { error } = await authClient.twoFactor.verifyTotp({
												code,
											});
											if (error) return "Check the code and try again.";
										} else {
											const result = await confirmed(() =>
												changeAccount({
													data: { action: "finish replacement", code },
												}),
											);
											if (!result.ok) return result.message ?? failed;
											setCodes(result.codes ?? []);
										}
										setUri("");
										setOpen(null);
									}, "Your authenticator is set up. Save your recovery codes."),
								)}
							>
								<AuthenticatorKey uri={uri} />
								{codeField("Six-digit code from the new entry")}
								{submit("Verify code")}
							</form>
						)}
						{open === "codes" && (
							<form
								className="space-y-3"
								onSubmit={form((value) =>
									run(async () => {
										const password = value("password") || undefined;
										const { data: fresh, error } = await confirmed(() =>
											authClient.twoFactor.generateBackupCodes({ password }),
										);
										if (error || !fresh)
											return data.password
												? "Check your password and try again."
												: failed;
										setCodes(fresh.backupCodes);
										setOpen(null);
									}, "Your previous recovery codes no longer work."),
								)}
							>
								{data.password && passwordField}
								{submit("Replace recovery codes")}
							</form>
						)}
					</Dialog>
				)}

				<div className="space-y-6" hidden={view !== "sign-in"}>
					<Block of="address">
						<p className="break-words text-sm">
							{data.email} · sign-in messages go here
						</p>
						{toggle("email", "Change email address")}
					</Block>

					<Block of="password">
						<p className="text-sm">
							{data.password
								? "You have a password."
								: "You sign in without a password."}
						</p>
						<div className="flex flex-wrap gap-2">
							{toggle(
								"password",
								data.password ? "Change password" : "Add a password",
							)}
							{data.password &&
								remove(
									"password",
									"Remove password",
									{ action: "remove method", method: "credential" },
									"Your password is removed.",
								)}
						</div>
					</Block>

					{(data.providers.length > 0 || data.linked.length > 0) && (
						<Block of="social">
							{data.linked.map((provider) => (
								<div
									key={provider}
									className="flex flex-wrap justify-between gap-3 text-sm"
								>
									<span>{names[provider]} linked</span>
									{remove(
										provider,
										`Remove ${names[provider]}`,
										{ action: "remove method", method: provider },
										`${names[provider]} is removed.`,
									)}
								</div>
							))}
							{data.providers
								.filter((provider) => !data.linked.includes(provider))
								.map((provider) => (
									<ProviderButton
										link
										key={provider}
										provider={provider}
										onClick={() =>
											run(async () => {
												const { error } = await confirmed(() =>
													authClient.linkSocial({
														provider,
														callbackURL: "/app/security",
														errorCallbackURL: "/app/security?error=link",
													}),
												);
												return error
													? "Could not link this account."
													: undefined;
											})
										}
									/>
								))}
							<p className="text-sm text-muted-foreground">
								Use an account with the same email address.
							</p>
						</Block>
					)}

					<Block of="authenticator">
						<p className="text-sm">
							{data.authenticator
								? "Your authenticator is set up."
								: "Not set up. With one, signing in with your password also asks for a code from your phone."}
							{data.required && " Your role in the association requires it."}
						</p>
						{data.authenticator ? (
							<div className="flex flex-wrap gap-2">
								{toggle("replace", "Replace authenticator")}
								{toggle("codes", "Replace recovery codes")}
								{!data.required &&
									remove(
										"authenticator",
										"Remove authenticator",
										{ action: "remove authenticator" },
										"Your authenticator is removed.",
									)}
							</div>
						) : (
							toggle("set up", "Set up an authenticator")
						)}
						{codes.length > 0 && open === null && (
							<RecoveryCodes codes={codes} />
						)}
					</Block>
				</div>

				{view === "devices" && (
					<Block of="devices">
						<ul className="divide-y text-sm">
							{data.sessions.map((session) => (
								<li
									key={session.id}
									className="flex flex-wrap items-center justify-between gap-3 py-2"
								>
									<span>
										{device(session.device)}
										<span
											className="block text-xs text-muted-foreground"
											suppressHydrationWarning
										>
											{session.current
												? "This device"
												: `Signed in ${times.format(session.startedAt)}`}
										</span>
									</span>
									{!session.current && (
										<button
											type="button"
											className={secondary}
											disabled={busy}
											onClick={() =>
												run(
													() => save({ action: "sign out", id: session.id }),
													"Signed out that device.",
												)
											}
										>
											Sign out
										</button>
									)}
								</li>
							))}
						</ul>
						{data.sessions.length > 1 && (
							<button
								type="button"
								className={button}
								disabled={busy}
								onClick={() =>
									run(
										() => save({ action: "sign out", id: null }),
										"Signed out everywhere else.",
									)
								}
							>
								Sign out all other devices
							</button>
						)}
					</Block>
				)}
				{view === "notices" && (
					<Block of="communication">
						<CommunicationSetting />
					</Block>
				)}
				<PersonalSettings only={personal[view]} />
				{view === "sign-in" && <RecoveryPanel options={data.recovery} />}
			</section>
		</SaidContext>
	);
}
// What nobody else can set for the person has an entry in `kept`. Everything
// else belongs into `PersonalSettings`, which an administrator also gets.
function Block({ of, children }: { of: Kept; children: ReactNode }) {
	return (
		<section className="space-y-2 border-t pt-4">
			<h2 className="font-medium">{kept[of].title}</h2>
			{children}
		</section>
	);
}
