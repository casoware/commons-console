import { IconBuildingCommunity } from "@tabler/icons-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { z } from "zod";
import { ThemeSelector } from "#/components/theme-selector";
import { getSignInState } from "#/features/account/account.functions";
import { finishRecovery } from "#/features/account/recovery.functions";
import {
	AuthenticatorKey,
	button,
	input,
	outline,
	ProviderButton,
	RecoveryCodes,
	secondary,
} from "#/features/account/security";
import { PublicHome } from "#/features/site/published";
import { publicSite } from "#/features/site/site.functions";
import { authClient } from "#/lib/auth-client";
import { safeInternalRedirect } from "#/lib/safe-redirect";

export const Route = createFileRoute("/")({
	validateSearch: z.object({
		redirect: z.string().optional(),
		error: z.string().optional(),
	}),
	loader: async () => {
		const [initial, site] = await Promise.all([getSignInState(), publicSite()]);
		return { initial, site };
	},
	gcTime: 0,
	component: Landing,
});

const slow = (error: { status?: number; message?: string }) =>
	error.status === 429
		? (error.message ?? "Too many attempts. Wait a minute and try again.")
		: error.status === 503
			? "Email is not available now. Try again later."
			: undefined;

const titles = {
	start: "Sign in",
	choose: "Sign in",
	password: "Enter your password",
	link: "Finish signing in",
	sent: "Check your email",
	code: "Enter your code",
	enroll: "Set up your authenticator",
	confirm: "Set up your authenticator",
	challenge: "Verify your sign-in",
	ready: "You’re signed in",
	forgot: "Reset your password",
	resetSent: "Check your email",
	reset: "Set a new password",
};
type Step = keyof typeof titles;
const factors = {
	app: "Use your authenticator",
	recovery: "Use a recovery code",
	email: "Email me a code",
};
type Factor = keyof typeof factors;
const sixDigits = ["code", "challenge", "confirm"];
function Landing() {
	const { initial, site } = Route.useLoaderData();
	const { redirect, error } = Route.useSearch();
	const [destination, setDestination] = useState(
		safeInternalRedirect(redirect),
	);
	const [step, setStep] = useState<Step>(initial.phase);
	const [email, setEmail] = useState("");
	const [recovering, setRecovering] = useState(false);
	const [token, setToken] = useState("");
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState(
		error
			? "Could not sign in that way. Use your email address, then link the account under Account security."
			: "",
	);
	const [setup, setSetup] = useState<{ uri: string; codes: string[] } | null>(
		null,
	);
	const [factor, setFactor] = useState<Factor>("app");
	const [emailedCode, setEmailedCode] = useState(initial.emailedCode);
	const [hasPassword, setHasPassword] = useState(initial.password);
	const showSite =
		!!(
			site.name ||
			site.entries.length ||
			site.notices.length ||
			site.events.length
		) &&
		!redirect &&
		!error &&
		(step === "start" || step === "ready");
	const [hydrated, setHydrated] = useState(false);
	useEffect(() => {
		const fragment = new URLSearchParams(location.hash.slice(1));
		const recover = fragment.get("recover");
		const reset = recover ?? fragment.get("reset");
		const link = fragment.get("link");
		const invited = fragment.get("email");
		if (recover) setRecovering(true);
		if (invited) setEmail(invited);
		if (reset || link) {
			setToken(reset ?? link ?? "");
			setStep(reset ? "reset" : "link");
			const target = fragment.get("to");
			if (link && target) setDestination(safeInternalRedirect(target));
		}
		if (reset || link || invited)
			window.history.replaceState(
				window.history.state,
				"",
				location.pathname + location.search,
			);
		setHydrated(true);
	}, []);
	function next(phase: Step) {
		setMessage("");
		setStep(phase);
	}
	// The first step worked. The server decides what this account still needs.
	async function proceed(password?: string) {
		const state = await getSignInState();
		setEmailedCode(state.emailedCode);
		setHasPassword(state.password);
		if (state.phase === "ready") window.location.assign(destination);
		else if (state.phase === "start") {
			next("start");
			setMessage("Sign in again.");
		} else if (state.phase === "challenge") next("challenge");
		else if (password || (state.recent && !state.password))
			await enroll(password);
		else next("enroll");
	}
	async function attempt(work: () => Promise<void>) {
		if (busy) return;
		setBusy(true);
		setMessage("");
		try {
			await work();
		} catch {
			setMessage("Unable to continue. Please try again.");
		} finally {
			setBusy(false);
		}
	}
	// Says the same for every address.
	const send = (kind: "link" | "code") =>
		attempt(async () => {
			const { error } =
				kind === "link"
					? await authClient.signIn.magicLink({
							email,
							callbackURL: destination,
						})
					: await authClient.emailOtp.sendVerificationOtp({
							email,
							type: "sign-in",
						});
			if (error) setMessage(slow(error) ?? "Check the email address.");
			else next(kind === "link" ? "sent" : "code");
		});
	const sendFactor = () =>
		attempt(async () => {
			const { error } = await authClient.twoFactor.sendOtp();
			if (error) setMessage(error.message ?? "Could not send a code.");
			else setMessage("We sent a code to your email address.");
		});
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const fields = new FormData(event.currentTarget);
		const password = String(fields.get("password") ?? "");
		const code = String(fields.get("code") ?? "").trim();
		void attempt(async () => {
			if (step === "start") {
				setEmail(String(fields.get("email") ?? "").trim());
				next("choose");
			} else if (step === "link") {
				const response = await fetch("/api/auth/magic-link/verify", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ token }),
				});
				setToken("");
				if (response.ok) await proceed();
				else {
					next("start");
					setMessage(
						"This link has expired or was already used. Enter your email address for a new one.",
					);
				}
			} else if (step === "code") {
				const { error } = await authClient.signIn.emailOtp({
					email,
					otp: code,
				});
				if (error)
					setMessage(
						slow(error) ?? "Check the code and try again, or send a new one.",
					);
				else await proceed();
			} else if (step === "forgot") {
				const address = String(fields.get("email") ?? "").trim();
				setEmail(address);
				const { error } = await authClient.requestPasswordReset({
					email: address,
				});
				if (error) setMessage(slow(error) ?? "Check the email address.");
				else next("resetSent");
			} else if (step === "reset") {
				if (password !== fields.get("confirm")) {
					setMessage("Passwords must match.");
					return;
				}
				const failed = recovering
					? !(await finishRecovery({ data: { token, password } }))
					: !!(
							await authClient.resetPassword({
								token,
								newPassword: password,
							})
						).error;
				if (failed) {
					setMessage(
						"Could not set your password. Request a fresh link and try again.",
					);
					return;
				}
				setToken("");
				setRecovering(false);
				next("start");
				setMessage("Your password is set. Sign in to continue.");
			} else if (step === "password") {
				const response = await authClient.signIn.email({ email, password });
				if (response.error)
					setMessage(
						slow(response.error) ??
							"Check your email and password and try again. If you never set a password, go back and choose a link or a code.",
					);
				else if (
					"twoFactorRedirect" in response.data &&
					response.data.twoFactorRedirect
				) {
					setEmailedCode(true);
					next("challenge");
				} else await proceed(password);
			} else if (step === "enroll") {
				await enroll(password || undefined);
			} else if (step === "challenge" || step === "confirm") {
				const result =
					step === "confirm" || factor === "app"
						? await authClient.twoFactor.verifyTotp({ code })
						: factor === "recovery"
							? await authClient.twoFactor.verifyBackupCode({ code })
							: await authClient.twoFactor.verifyOtp({ code });
				if (result.error)
					setMessage(
						slow(result.error) ??
							"Check the code and try again. If it expired, sign in again.",
					);
				else window.location.assign(destination);
			}
		});
	}
	async function enroll(password?: string) {
		const { data, error } = await authClient.twoFactor.enable({ password });
		if (error || data?.method !== "totp") {
			next("enroll");
			setMessage(
				hasPassword
					? "Check your password to set up your authenticator."
					: "Could not start the setup. Sign in again.",
			);
			return;
		}
		setSetup({ uri: data.totpURI, codes: data.backupCodes });
		next("confirm");
	}
	const needsCode = sixDigits.includes(step);
	const recovery = step === "challenge" && factor === "recovery";
	const submits: Partial<Record<Step, string>> = {
		start: "Continue",
		password: "Sign in",
		link: "Finish signing in",
		code: "Sign in",
		forgot: "Send reset link",
		reset: "Set password",
		enroll: "Continue",
		confirm: "Verify code",
		challenge: "Verify code",
	};
	return (
		<main className="min-h-screen bg-muted/30 text-foreground">
			<header className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 p-5">
				<div className="flex items-center gap-2 font-semibold">
					<IconBuildingCommunity size={23} aria-hidden /> Commons Console
				</div>
				<div className="flex items-center gap-3">
					<Link to="/records" className="text-sm font-medium hover:underline">
						Public records
					</Link>
					<ThemeSelector />
				</div>
			</header>
			<div
				className={
					showSite
						? "mx-auto grid max-w-5xl items-start gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_22rem]"
						: "mx-auto max-w-md px-4 py-6 sm:py-12"
				}
			>
				{showSite && <PublicHome site={site} />}
				<section className="min-w-0">
					{/* Wait for event handlers and reset-link processing before accepting input. */}
					<fieldset
						disabled={!hydrated}
						aria-labelledby="account-step"
						className="min-w-0 space-y-5 rounded-2xl border bg-card p-6 shadow-sm sm:p-8"
					>
						<h1
							id="account-step"
							className="text-2xl font-semibold tracking-tight"
						>
							{step === "reset" && recovering
								? "Recover your account"
								: titles[step]}
						</h1>
						<form
							key={step}
							method="post"
							className="space-y-4 text-sm"
							onSubmit={submit}
						>
							{step === "reset" && recovering && (
								<p>
									Replace your password, then sign in and set up a new
									authenticator. Previous recovery codes will expire.
								</p>
							)}
							{step === "enroll" && (
								<p>
									Your role in the association needs an authenticator app.
									{hasPassword && " Enter your password to set it up."}
								</p>
							)}
							{(step === "start" || step === "forgot") && (
								<label className="block font-medium">
									Email address
									<input
										key={email}
										className={input}
										required
										autoComplete="username"
										name="email"
										type="email"
										defaultValue={email}
									/>
								</label>
							)}
							{["choose", "sent", "code", "password"].includes(step) && (
								<p className="break-words">
									{step === "sent"
										? `If ${email} has an account, a sign-in link is on its way. Open it on this device. It expires in 15 minutes.`
										: step === "code"
											? `If ${email} has an account, a code is on its way. It expires in 10 minutes.`
											: email}
								</p>
							)}
							{step === "choose" && (
								<div className="space-y-2">
									<button
										type="button"
										className={`${button} w-full`}
										disabled={busy}
										onClick={() => send("link")}
									>
										Email me a sign-in link
									</button>
									<button
										type="button"
										className={outline}
										disabled={busy}
										onClick={() => send("code")}
									>
										Email me a 6-digit code
									</button>
									<button
										type="button"
										className={outline}
										onClick={() => next("password")}
									>
										Use my password
									</button>
								</div>
							)}
							{step === "password" && (
								<input
									type="email"
									name="email"
									autoComplete="username"
									value={email}
									readOnly
									hidden
								/>
							)}
							{(step === "password" ||
								step === "reset" ||
								(step === "enroll" && hasPassword)) && (
								<label className="block font-medium">
									{step === "reset" ? "New password" : "Password"}
									<input
										className={input}
										name="password"
										required
										autoComplete={
											step === "reset" ? "new-password" : "current-password"
										}
										type="password"
										minLength={step === "reset" ? 12 : undefined}
										maxLength={128}
									/>
								</label>
							)}
							{step === "reset" && (
								<>
									<span className="text-muted-foreground">
										Use at least 12 characters.
									</span>
									<label className="block font-medium">
										Confirm password
										<input
											name="confirm"
											type="password"
											required
											autoComplete="new-password"
											className={input}
										/>
									</label>
								</>
							)}
							{step === "resetSent" && (
								<p>
									If that address has an account, you’ll receive a link to set
									your password. The link expires in 30 minutes.
								</p>
							)}
							{step === "confirm" && setup && (
								<>
									<AuthenticatorKey uri={setup.uri} />
									<RecoveryCodes codes={setup.codes} />
								</>
							)}
							{needsCode && (
								<label className="block font-medium">
									{recovery
										? "Recovery code"
										: step === "code" ||
												(step === "challenge" && factor === "email")
											? "Six-digit code from your email"
											: "Six-digit authenticator code"}
									<input
										key={factor}
										name="code"
										required
										className={input}
										autoComplete="one-time-code"
										inputMode={recovery ? "text" : "numeric"}
										pattern={recovery ? undefined : "\\s*[0-9]{6}\\s*"}
									/>
								</label>
							)}
							{message && <p role="status">{message}</p>}
							{step === "ready" ? (
								<a href={destination} className={`${button} w-full`}>
									Open dashboard
								</a>
							) : (
								submits[step] && (
									<button
										className={`${button} w-full`}
										type="submit"
										disabled={busy}
									>
										{busy ? "Please wait…" : submits[step]}
									</button>
								)
							)}
						</form>
						{step === "challenge" && (
							<div className="flex flex-wrap gap-x-4 gap-y-2">
								{(Object.keys(factors) as Factor[])
									.filter(
										(id) =>
											(id !== factor || id === "email") &&
											(id !== "email" || emailedCode),
									)
									.map((id) => (
										<button
											key={id}
											type="button"
											className={secondary}
											disabled={busy}
											onClick={() => {
												setFactor(id);
												setMessage("");
												if (id === "email") void sendFactor();
											}}
										>
											{id === "email" && factor === "email"
												? "Send a new code"
												: factors[id]}
										</button>
									))}
							</div>
						)}
						{(step === "sent" || step === "code") && (
							<button
								type="button"
								className={secondary}
								disabled={busy}
								onClick={() => send(step === "sent" ? "link" : "code")}
							>
								{step === "sent" ? "Send a new link" : "Send a new code"}
							</button>
						)}
						{(step === "password" || (step === "enroll" && hasPassword)) && (
							<button
								type="button"
								className={secondary}
								onClick={() => next("forgot")}
							>
								Forgot password?
							</button>
						)}
						{step === "start" && initial.providers.length > 0 && (
							<div className="space-y-2 border-t pt-4">
								{initial.providers.map((provider) => (
									<ProviderButton
										key={provider}
										provider={provider}
										onClick={async () => {
											const result = await authClient.signIn.social({
												provider,
												callbackURL: `/?redirect=${encodeURIComponent(destination)}`,
												errorCallbackURL: "/?error=provider",
											});
											if (result.error)
												setMessage("This provider is unavailable.");
										}}
									/>
								))}
							</div>
						)}
						{step !== "start" && (
							<button
								type="button"
								className={`${secondary} block`}
								onClick={async () => {
									if (["choose", "password", "sent", "code"].includes(step)) {
										next(step === "choose" ? "start" : "choose");
										return;
									}
									await authClient.signOut();
									window.location.assign("/");
								}}
							>
								{step === "ready"
									? "Sign out"
									: step === "choose"
										? "Use another email address"
										: ["password", "sent", "code"].includes(step)
											? "Choose another way"
											: "Back to sign in"}
							</button>
						)}
					</fieldset>
				</section>
			</div>
		</main>
	);
}
