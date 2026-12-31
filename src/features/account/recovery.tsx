import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { changeRecovery, type readRecovery } from "./recovery.functions";
import { button, input, secondary } from "./security";

export function RecoveryPanel({
	options,
}: {
	options: Awaited<ReturnType<typeof readRecovery>>;
}) {
	const router = useRouter();
	const [message, setMessage] = useState("");
	const [busy, setBusy] = useState(false);
	if (!options) return null;
	async function apply(
		data:
			| { cancel: string }
			| { targetId: string; evidenceId: string; approved: true },
	) {
		if (busy) return;
		setBusy(true);
		setMessage("");
		try {
			if (!(await changeRecovery({ data }))) throw new Error();
			await router.invalidate();
			setMessage(
				"cancel" in data
					? "Link cancelled."
					: "Recovery link sent to the verified account address.",
			);
		} catch {
			setMessage(
				"Could not confirm recovery. Check permissions and email setup.",
			);
		} finally {
			setBusy(false);
		}
	}
	return (
		<section className="grid min-w-0 gap-3 border-t pt-5 text-sm">
			<h2 className="text-lg font-semibold">Recover another account</h2>
			<p>
				Verify the person under the association’s policy and save the evidence
				in a private document. Approval signs out their devices and sends a
				single-use link to their verified address. The link expires in 30
				minutes.
			</p>
			<form
				onSubmit={async (event) => {
					event.preventDefault();
					const form = event.currentTarget;
					const d = new FormData(form);
					await apply({
						targetId: String(d.get("target")),
						evidenceId: String(d.get("evidence")),
						approved: true,
					});
					form.reset();
				}}
			>
				<fieldset disabled={busy} className="grid min-w-0 gap-3">
					<label>
						Account
						<select className={input} required name="target" defaultValue="">
							<option value="" disabled>
								Choose an account
							</option>
							{options.targets.map((t) => (
								<option key={t.id} value={t.id}>
									{t.name} · {t.email}
								</option>
							))}
						</select>
					</label>
					<label>
						Evidence document
						<select className={input} required name="evidence" defaultValue="">
							<option value="" disabled>
								Choose a version
							</option>
							{options.evidence.map((d) => (
								<option value={d.id} key={d.id}>
									{d.name} · v{d.version}
								</option>
							))}
						</select>
					</label>
					<label>
						<input type="checkbox" required /> I verified this person’s identity
						and approve this evidence for recovery.
					</label>
					<button type="submit" className={button}>
						Approve recovery and sign out devices
					</button>
				</fieldset>
			</form>
			<p role="status">{message}</p>
			{options.activeRequests.map((row) => (
				<div key={row.id} className="flex flex-wrap items-center gap-3">
					{row.target} · Expires {row.expiresAt.toLocaleTimeString()}
					<button
						className={secondary}
						type="button"
						disabled={busy}
						onClick={() => apply({ cancel: row.id })}
					>
						Cancel link
					</button>
				</div>
			))}
		</section>
	);
}
