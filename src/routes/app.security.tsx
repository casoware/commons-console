import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { getAccountSettings } from "#/features/account/account.functions";
import { RecoveryPanel } from "#/features/account/recovery";
import { readRecovery } from "#/features/account/recovery.functions";
import {
	button,
	input,
	ProviderButton,
	RecoveryCodes,
} from "#/features/account/security";
import { authClient } from "#/lib/auth-client";
export const Route = createFileRoute("/app/security")({
	loader: async () => ({
		...(await getAccountSettings()),
		recovery: await readRecovery(),
	}),
	gcTime: 0,
	preload: false,
	component: Security,
});
function Security() {
	const { providers, otherSessions, recovery } = Route.useLoaderData();
	const [codes, setCodes] = useState<string[]>([]);
	const [other, setOther] = useState(otherSessions);
	const [message, setMessage] = useState("");
	const [busy, setBusy] = useState(false);
	return (
		<section className="max-w-lg space-y-6">
			<h1 className="text-2xl font-semibold">Account security</h1>
			<section className="space-y-3">
				<h2 className="font-medium">Signed-in devices</h2>
				<p className="text-sm">
					{other === 0
						? "This is your only session."
						: `You have ${other} other ${other === 1 ? "session" : "sessions"}.`}
				</p>
				{other > 0 && (
					<button
						type="button"
						className={button}
						onClick={async () => {
							const result = await authClient.revokeOtherSessions();
							if (result.error)
								setMessage("Could not sign out other sessions.");
							else {
								setOther(0);
								setMessage("Signed out everywhere else.");
							}
						}}
					>
						Sign out other sessions
					</button>
				)}
			</section>
			{providers.length > 0 && (
				<section className="space-y-3 border-t pt-5">
					<h2 className="font-medium">Linked sign-in methods</h2>
					<p className="text-sm">
						Use an account with the same email address. Your second factor
						remains required.
					</p>
					{providers.map(({ provider, linked }) =>
						linked ? (
							<p key={provider}>
								{provider === "google" ? "Google" : "Facebook"} linked
							</p>
						) : (
							<ProviderButton
								link
								key={provider}
								provider={provider}
								onClick={async () => {
									const result = await authClient.linkSocial({
										provider,
										callbackURL: "/app/security",
										errorCallbackURL: "/?error=link",
									});
									if (result.error) setMessage("Could not link this account.");
								}}
							/>
						),
					)}
				</section>
			)}
			<form
				className="space-y-3 border-t pt-5"
				onSubmit={async (event) => {
					event.preventDefault();
					const form = event.currentTarget;
					const password = String(new FormData(form).get("password") ?? "");
					form.reset();
					setBusy(true);
					try {
						const result = await authClient.twoFactor.generateBackupCodes({
							password,
						});
						if (result.error) {
							setMessage("Check your password and try again.");
							return;
						}
						setMessage("");
						setCodes(result.data.backupCodes);
					} finally {
						setBusy(false);
					}
				}}
			>
				<h2 className="font-medium">Recovery codes</h2>
				<p className="text-sm">
					Replacing your codes immediately invalidates all previous codes.
				</p>
				<label className="block text-sm font-medium">
					Current password
					<input
						className={input}
						type="password"
						name="password"
						required
						autoComplete="current-password"
					/>
				</label>
				<button disabled={busy} type="submit" className={button}>
					Replace recovery codes
				</button>
				{codes.length > 0 && <RecoveryCodes codes={codes} />}
			</form>
			<p role="status">{message}</p>
			<RecoveryPanel options={recovery} />
		</section>
	);
}
