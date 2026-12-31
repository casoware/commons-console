import { IconBuildingCommunity } from "@tabler/icons-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { z } from "zod";
import { ThemeSelector } from "#/components/theme-selector";
import { getSignInState } from "#/features/account/account.functions";
import { finishRecovery } from "#/features/account/recovery.functions";
import {
	button,
	input,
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

const titles = {
	password: "Sign in",
	enroll: "Set up your authenticator",
	challenge: "Verify your sign-in",
	ready: "You’re signed in",
	forgot: "Reset your password",
	sent: "Check your email",
	reset: "Set a new password",
	confirm: "Confirm your authenticator",
};
type Step = keyof typeof titles;
function Landing() {
	const { initial, site } = Route.useLoaderData();
	const { redirect, error } = Route.useSearch();
	const destination = safeInternalRedirect(redirect);
	const [step, setStep] = useState<Step>(initial.phase as Step);
	const [recovering, setRecovering] = useState(false);
	const [token, setToken] = useState("");
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState(
		error
			? "Could not sign in. Use your password to check linked accounts."
			: "",
	);
	const [setup, setSetup] = useState<{ key: string; codes: string[] } | null>(
		null,
	);
	const [backup, setBackup] = useState(false);
	const showSite =
		!!(
			site.name ||
			site.entries.length ||
			site.notices.length ||
			site.events.length
		) &&
		!redirect &&
		!error &&
		(step === "password" || step === "ready");
	const [hydrated, setHydrated] = useState(false);
	useEffect(() => {
		const fragment = new URLSearchParams(location.hash.slice(1));
		const recover = fragment.get("recover");
		const reset = recover ?? fragment.get("reset");
		if (recover) setRecovering(true);
		if (reset) {
			setToken(reset);
			setStep("reset");
			window.history.replaceState(window.history.state, "", location.pathname);
		}
		setHydrated(true);
	}, []);
	function next(phase: Step) {
		setMessage("");
		setStep(phase);
	}
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (busy) return;
		setBusy(true);
		setMessage("");
		const fields = new FormData(event.currentTarget);
		const email = String(fields.get("email") ?? "").trim();
		const password = String(fields.get("password") ?? "");
		const code = String(fields.get("code") ?? "").trim();
		try {
			if (step === "forgot") {
				await authClient.requestPasswordReset({ email });
				next("sent");
			} else if (step === "reset") {
				if (password !== fields.get("confirm")) {
					setMessage("Passwords must match.");
					return;
				}
				const result = recovering
					? { error: !(await finishRecovery({ data: { token, password } })) }
					: await authClient.resetPassword({
							token,
							newPassword: password,
						});
				if (result.error) {
					setMessage(
						"Could not set your password. Request a fresh link and try again.",
					);
					return;
				}
				setToken("");
				setRecovering(false);
				next("password");
				setMessage("Your password is set. Sign in to continue.");
			} else if (step === "password") {
				const response = await authClient.signIn.email({ email, password });
				if (response.error) {
					setMessage("Check your email and password and try again.");
					return;
				}
				if (
					"twoFactorRedirect" in response.data &&
					response.data.twoFactorRedirect
				)
					next("challenge");
				else {
					const state = await getSignInState();
					if (state.phase === "ready") window.location.assign(destination);
					else if (state.phase === "enroll") await enroll(password);
					else next("challenge");
				}
			} else if (step === "enroll") {
				await enroll(password);
			} else if (step === "challenge" || step === "confirm") {
				const result = backup
					? await authClient.twoFactor.verifyBackupCode({ code })
					: await authClient.twoFactor.verifyTotp({ code });
				if (result.error) {
					setMessage(
						"Check the code and try again. If it expired, sign in again.",
					);
					return;
				}
				window.location.assign(destination);
			}
		} catch {
			setMessage("Unable to continue. Please try again.");
		} finally {
			setBusy(false);
		}
	}
	async function enroll(password: string) {
		const { data } = await authClient.twoFactor.enable({ password });
		if (data?.method !== "totp") {
			next("enroll");
			setMessage("Check your password to set up your authenticator.");
			return;
		}
		const key = new URL(data.totpURI).searchParams.get("secret");
		if (!key) throw new Error();
		setSetup({ key, codes: data.backupCodes });
		next("confirm");
	}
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
								<p>Confirm your password to connect an authenticator app.</p>
							)}
							{(step === "password" || step === "forgot") && (
								<label className="block font-medium">
									Email address
									<input
										className={input}
										required
										autoComplete="username"
										name="email"
										type="email"
									/>
								</label>
							)}
							{(step === "password" ||
								step === "reset" ||
								step === "enroll") && (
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
							{step === "sent" && (
								<p>
									If that address has an account, you’ll receive a link to set
									your password. The link expires in 30 minutes.
								</p>
							)}
							{step === "confirm" && setup && (
								<>
									<p>
										In your authenticator app, add a time-based account for
										Commons Console. Enter this setup key.
									</p>
									<code className="block break-all rounded-md bg-muted p-3 select-all">
										{setup.key}
									</code>
									<RecoveryCodes codes={setup.codes} />
								</>
							)}
							{(step === "challenge" || step === "confirm") && (
								<>
									<label className="block font-medium">
										{backup ? "Recovery code" : "Six-digit authenticator code"}
										<input
											key={String(backup)}
											name="code"
											required
											className={input}
											autoComplete="one-time-code"
											inputMode={backup ? "text" : "numeric"}
											pattern={backup ? undefined : "[0-9]{6}"}
										/>
									</label>
									{step === "challenge" && (
										<button
											type="button"
											className={secondary}
											onClick={() => {
												setBackup(!backup);
												setMessage("");
											}}
										>
											{backup
												? "Use your authenticator"
												: "Use a recovery code"}
										</button>
									)}
								</>
							)}
							{message && <p role="status">{message}</p>}
							{step === "ready" ? (
								<a href={destination} className={`${button} w-full`}>
									Open dashboard
								</a>
							) : (
								step !== "sent" && (
									<button
										className={`${button} w-full`}
										type="submit"
										disabled={busy}
									>
										{busy
											? "Please wait…"
											: step === "password"
												? "Sign in"
												: step === "forgot"
													? "Send reset link"
													: step === "reset"
														? "Set password"
														: step === "enroll"
															? "Continue"
															: "Verify code"}
									</button>
								)
							)}
						</form>
						{step === "password" && (
							<>
								<button
									type="button"
									className={secondary}
									onClick={() => next("forgot")}
								>
									Forgot password?
								</button>
								{initial.providers.length > 0 && (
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
							</>
						)}
						{step !== "password" && (
							<button
								type="button"
								className={secondary}
								onClick={async () => {
									await authClient.signOut();
									window.location.assign("/");
								}}
							>
								{step === "ready" ? "Sign out" : "Back to sign in"}
							</button>
						)}
					</fieldset>
				</section>
			</div>
		</main>
	);
}
