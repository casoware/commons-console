import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { DialogButton, DialogForm, SaidContext } from "#/components/dialog";
import { Hint } from "#/components/hint";
import { EvidenceField } from "../documents/evidence-field";
import { changeRecovery, type readRecovery } from "./recovery.functions";
import { input, secondary } from "./security";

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
		if (busy) return false;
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
			return true;
		} catch {
			setMessage(
				"Could not confirm recovery. Check permissions and email setup.",
			);
			return false;
		} finally {
			setBusy(false);
		}
	}
	return (
		<SaidContext value={message}>
			<section
				id="recovery"
				className="grid min-w-0 scroll-mt-20 gap-3 border-t pt-5 text-sm"
			>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h2 className="font-medium">
						Recover another account
						<Hint>
							Verify the person under the association’s policy and add the
							evidence here. Only account custodians can open it. Approval signs
							out their devices and sends a single-use link to their verified
							address. The link expires in 30 minutes.
						</Hint>
					</h2>
					<DialogButton
						label="Start a recovery"
						title="Recover another account"
					>
						<DialogForm
							label="Approve recovery and sign out devices"
							save={(d) =>
								apply({
									targetId: String(d.get("target")),
									evidenceId: String(d.get("evidence")),
									approved: true,
								})
							}
						>
							<label>
								Account
								<select
									className={input}
									required
									name="target"
									defaultValue=""
								>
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
							<EvidenceField
								kind="recovery"
								label="Identity evidence"
								name="evidence"
								empty="Choose a file"
								options={options.evidence}
								required
								className={input}
							/>
							<label>
								<input type="checkbox" required /> I verified this person’s
								identity and approve this evidence for recovery.
							</label>
						</DialogForm>
					</DialogButton>
				</div>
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
		</SaidContext>
	);
}
