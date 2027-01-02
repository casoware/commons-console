import { createFileRoute, useLoaderData } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { z } from "zod";
import {
	confirmNewAddress,
	getSignInState,
} from "#/features/account/account.functions";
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
import { codeMinutes } from "#/features/account/step-up";
import { PublicScreen } from "#/features/site/shell";
import { siteFrame } from "#/features/site/site.functions";
import { authClient } from "#/lib/auth-client";
import { safeInternalRedirect } from "#/lib/safe-redirect";

export const Route = createFileRoute("/sign-in")({
	validateSearch: z.object({
		redirect: z.string().optional(),
		error: z.string().optional(),
		// From the link in a sign-in message. The router reads digits as a number.
		email: z.string().optional().catch(undefined),
		code: z.union([z.string(), z.number()]).optional().catch(undefined),
	}),
	loader: async () => {
		const [initial, frame] = await Promise.all([getSignInState(), siteFrame()]);
		return { initial, frame };
	},
	gcTime: 0,
	head: ({ matches }) => {
		const root = matches[0]?.loaderData as { name?: string } | undefined;
		return {
			meta: [{ title: root?.name ? `Sign in · ${root.name}` : "Sign in" }],
		};
	},
	component: SignIn,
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
	address: "Confirm your new address",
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
};
type Factor = keyof typeof factors;
const sixDigits = ["code", "challenge", "confirm"];
function SignIn() {
	const { initial, frame } = Route.useLoaderData();
	const community = useLoaderData({ from: "__root__" })?.name;
	const { redirect, error, email: linkedEmail, code } = Route.useSearch();
	const [destination] = useState(safeInternalRedirect(redirect));
	// What the opened link brought. The address bar loses it, and nothing happens
	// until the person presses the button.
	const [linked, setLinked] = useState(
		linkedEmail && code !== undefined ? String(code) : "",
	);
	const [step, setStep] = useState<Step>(linked ? "code" : initial.phase);
	const [email, setEmail] = useState((linked && linkedEmail) || "");
	const [sent, setSent] = useState(false);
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
	const [hasPassword, setHasPassword] = useState(initial.password);
	const [hydrated, setHydrated] = useState(false);
	useEffect(() => {
		const fragment = new URLSearchParams(location.hash.slice(1));
		const recover = fragment.get("recover");
		const reset = recover ?? fragment.get("reset");
		const address = fragment.get("address");
		const invited = fragment.get("email");
		if (recover) setRecovering(true);
		if (invited) setEmail(invited);
		if (reset) {
			setToken(reset);
			setStep("reset");
		}
		if (address) {
			setToken(address);
			setStep("address");
		}
		const query = new URLSearchParams(location.search);
		const linked = query.has("email") || query.has("code");
		if (reset || address || invited || linked) {
			query.delete("email");
			query.delete("code");
			window.history.replaceState(
				window.history.state,
				"",
				location.pathname + (query.size ? `?${query}` : ""),
			);
		}
		setHydrated(true);
	}, []);
	function next(phase: Step) {
		setMessage("");
		setStep(phase);
	}
	// The first step worked. The server decides what this account still needs.
	async function proceed(password?: string) {
		const state = await getSignInState();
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
	const send = () =>
		attempt(async () => {
			const { error } = await authClient.emailOtp.sendVerificationOtp({
				email,
				type: "sign-in",
				// For the link in the message, which may open in another browser.
				fetchOptions: { query: { redirect: destination } },
			});
			if (error) setMessage(slow(error) ?? "Check the email address.");
			else {
				setLinked("");
				setSent(true);
				next("code");
			}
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
			} else if (step === "address") {
				const done = await confirmNewAddress({ data: { token } });
				setToken("");
				next("start");
				setMessage(
					done
						? "Your new address is confirmed. Sign in with it to continue."
						: "This link has expired or was already used. Ask the administrator for a new one.",
				);
			} else if (step === "code") {
				const { error } = await authClient.signIn.emailOtp({
					email,
					otp: code,
				});
				if (error)
					setMessage(
						slow(error) ??
							"This code does not work. It may have expired or been used. Check it, or send a new message.",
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
							"Check your email and password and try again. If you never set a password, go back and choose a sign-in message.",
					);
				else if (
					"twoFactorRedirect" in response.data &&
					response.data.twoFactorRedirect
				)
					next("challenge");
				else await proceed(password);
			} else if (step === "enroll") {
				await enroll(password || undefined);
			} else if (step === "challenge" || step === "confirm") {
				const result =
					step === "confirm" || factor === "app"
						? await authClient.twoFactor.verifyTotp({ code })
						: await authClient.twoFactor.verifyBackupCode({ code });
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
	const otherFactor: Factor = factor === "app" ? "recovery" : "app";
	const submits: Partial<Record<Step, string>> = {
		start: "Continue",
		password: "Sign in",
		address: "Use this address",
		code: "Sign in",
		forgot: "Send reset link",
		reset: "Set password",
		enroll: "Continue",
		confirm: "Verify code",
		challenge: "Verify code",
	};
	return (
		<PublicScreen frame={frame} narrow>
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
							: step === "code" && linked
								? "Finish signing in"
								: titles[step] === titles.start && community
									? `${titles.start} to ${community}`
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
						{step === "address" && (
							<p>
								An administrator asked to use this email address for your
								account. Confirm it to sign in with it from now on. Your old
								address stops working and every device is signed out.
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
						{["choose", "code", "password"].includes(step) && (
							<p className="break-words">
								{step !== "code"
									? email
									: linked
										? `Sign in on this device as ${email}.`
										: sent
											? `If ${email} has an account, a message is on its way. Enter the code from it, or open the link in it on any device. Both work for ${codeMinutes} minutes.`
											: `Enter the code from the newest message to ${email}.`}
							</p>
						)}
						{step === "choose" && (
							<div className="space-y-2">
								<button
									type="button"
									className={`${button} w-full`}
									disabled={busy}
									onClick={send}
								>
									Email me a sign-in message
								</button>
								<button
									type="button"
									className={outline}
									onClick={() => next("password")}
								>
									Use my password
								</button>
								<button
									type="button"
									className={`${secondary} pt-2`}
									onClick={() => {
										setLinked("");
										setSent(false);
										next("code");
									}}
								>
									I have a code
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
									: step === "code"
										? "Six-digit code from your email"
										: "Six-digit authenticator code"}
								<input
									key={`${factor} ${linked}`}
									defaultValue={step === "code" ? linked : undefined}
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
						<>
							<button
								type="button"
								className={secondary}
								disabled={busy}
								onClick={() => {
									setFactor(otherFactor);
									setMessage("");
								}}
							>
								{factors[otherFactor]}
							</button>
							<p className="text-sm text-muted-foreground">
								Lost your authenticator and your recovery codes? Ask the
								superuser of the association to reset them.
							</p>
						</>
					)}
					{step === "code" && (
						<button
							type="button"
							className={secondary}
							disabled={busy}
							onClick={send}
						>
							Send a new message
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
											callbackURL: `/sign-in?redirect=${encodeURIComponent(destination)}`,
											errorCallbackURL: "/sign-in?error=provider",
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
								if (["choose", "password", "code"].includes(step)) {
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
									: ["password", "code"].includes(step)
										? "Choose another way"
										: "Back to sign in"}
						</button>
					)}
				</fieldset>
			</section>
		</PublicScreen>
	);
}
