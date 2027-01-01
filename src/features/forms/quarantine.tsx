import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { button, panel } from "../site/published";
import { doubts, keepDays } from "./abuse";
import { decideQuarantine, listQuarantine } from "./forms.functions";

export const useQuarantine = (scope: string, enabled: boolean) =>
	useQuery({
		queryKey: ["quarantine", scope],
		queryFn: () => listQuarantine(),
		enabled,
		gcTime: 0,
		retry: false,
	});
/** Submissions that look like a robot sent them. */
export function Quarantine({ scope }: { scope: string }) {
	const client = useQueryClient();
	const [busy, setBusy] = useState(false);
	const [discarding, setDiscarding] = useState("");
	const query = useQuarantine(scope, true);
	async function decide(id: string, action: "release" | "discard") {
		setBusy(true);
		try {
			await decideQuarantine({ data: { id, action } });
			toast.success(
				action === "release"
					? "Released. It is now with the other submissions."
					: "Discarded",
			);
		} catch {
			toast.error("Could not update. Check the access and refresh.");
		} finally {
			setDiscarding("");
			await Promise.all([
				client.invalidateQueries({ queryKey: ["quarantine"] }),
				client.invalidateQueries({ queryKey: ["requests"] }),
			]);
			setBusy(false);
		}
	}
	if (query.isError)
		return <p role="alert">Submissions to check are unavailable.</p>;
	if (query.isPending) return <p role="status">Loading…</p>;
	if (!query.data.length) return <p>Nothing is set aside.</p>;
	return (
		<section className={panel}>
			<p className="text-sm text-muted-foreground">
				These may come from a robot. Nobody was told about them, and the sender
				got no receipt. They are removed after {keepDays} days.
			</p>
			<ul className="divide-y">
				{query.data.map((row) => (
					<li
						key={row.id}
						className="grid min-w-0 gap-2 py-3 [overflow-wrap:anywhere]"
					>
						<div>
							<strong>{row.title}</strong> ·{" "}
							{row.createdAt.toLocaleString("en-US")}
							<button
								type="button"
								className="block text-xs underline"
								onClick={() =>
									navigator.clipboard.writeText(row.id).then(
										() => toast.success("Copied"),
										() => toast.error("Copy failed"),
									)
								}
							>
								Copy reference
							</button>
						</div>
						<ul className="list-disc pl-5 text-sm">
							{row.reasons.map((reason) => (
								<li key={reason}>{doubts[reason]}</li>
							))}
						</ul>
						{row.canRead ? (
							<details>
								<summary className="w-fit cursor-pointer text-sm font-medium">
									What it says
								</summary>
								<dl className="mt-2 grid gap-2 text-sm">
									<div>
										<dt className="text-muted-foreground">Receipt email</dt>
										<dd>{row.receiptEmail}</dd>
									</div>
									{row.answers.map((answer) => (
										<div key={answer.id}>
											<dt className="text-muted-foreground">{answer.label}</dt>
											<dd className="whitespace-pre-wrap">{answer.value}</dd>
										</div>
									))}
								</dl>
							</details>
						) : (
							<p className="text-sm text-muted-foreground">
								Only the reviewer of this form can read the answers.
							</p>
						)}
						<div className="flex flex-wrap gap-2">
							<button
								type="button"
								className={button}
								disabled={busy}
								onClick={() => decide(row.id, "release")}
							>
								Release
							</button>
							{discarding === row.id ? (
								<>
									<button
										type="button"
										className={`${button} text-destructive`}
										disabled={busy}
										onClick={() => decide(row.id, "discard")}
									>
										Discard for good
									</button>
									<button
										type="button"
										className={button}
										disabled={busy}
										onClick={() => setDiscarding("")}
									>
										Keep
									</button>
								</>
							) : (
								<button
									type="button"
									className={button}
									disabled={busy}
									onClick={() => setDiscarding(row.id)}
								>
									Discard
								</button>
							)}
						</div>
					</li>
				))}
			</ul>
		</section>
	);
}
