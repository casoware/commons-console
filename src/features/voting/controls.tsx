import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { confirmed } from "../account/confirm";
import { local } from "../meetings/controls";
import { button, field, panel } from "../site/published";
import { type Input, input } from "./model";
import { currentVotes, updateVote, type votingDesk } from "./voting.functions";

export type Data = Awaited<ReturnType<typeof votingDesk>>;
export type Contest = Data["contests"][number];
export type Seat = Data["seats"][number];
export function OpenVotes({ scope }: { scope: string }) {
	const query = useQuery({
		queryKey: ["open-votes", scope],
		queryFn: () => currentVotes(),
		gcTime: 0,
		refetchInterval: 30000,
	});
	if (!query.data?.length) return null;
	return (
		<section className={panel}>
			{query.data.map((v) => (
				<Link
					to="/app/voting"
					hash={v.id}
					className="block font-semibold underline"
					key={v.id}
				>
					{v.binding ? "Recorded vote open" : "Nonbinding poll"} · {v.title}
				</Link>
			))}
		</section>
	);
}
export function Save({
	children,
	label,
	create,
	grid,
	done,
}: {
	children?: ReactNode;
	label: string;
	create: (data: FormData) => Input;
	grid?: boolean;
	done?: () => void;
}) {
	const client = useQueryClient();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	return (
		<form
			onSubmit={async (e) => {
				e.preventDefault();
				if (busy) return;
				setBusy(true);
				setError("");
				const form = e.currentTarget;
				try {
					const data = create(new FormData(form));
					if (!input.safeParse(data).success) {
						setError(
							"Review selection limits, dates, authority and required fields.",
						);
						return;
					}
					const saved = await confirmed(() => updateVote({ data }));
					if (!saved.ok) {
						setError(
							saved.message ??
								"Check eligibility, authority, deadline and current status. Refresh to see changes.",
						);
						return;
					}
					toast(data.action === "cast" ? "Participation recorded" : "Saved");
					form.reset();
					done?.();
					await Promise.all(
						["votes", "open-votes", "events"].map((key) =>
							client.invalidateQueries({ queryKey: [key] }),
						),
					);
				} catch {
					setError("Change unconfirmed. Refresh before trying again.");
				} finally {
					setBusy(false);
				}
			}}
		>
			<fieldset
				disabled={busy}
				className={`min-w-0 items-end gap-3 disabled:opacity-50 ${grid ? "grid sm:grid-cols-2" : "flex flex-wrap"}`}
			>
				{children}
				<button type="submit" className={button}>
					{label}
				</button>
			</fieldset>
			{error && (
				<p className="text-destructive" role="alert">
					{error}
				</p>
			)}
		</form>
	);
}
export function Note({
	name = "note",
	label = "Reason or evidence reference",
}: {
	name?: string;
	label?: string;
}) {
	return (
		<label className="min-w-0 grow">
			{label}
			<textarea required name={name} className={field} maxLength={500} />
		</label>
	);
}
export function Received({ label }: { label: string }) {
	return (
		<label>
			{label}
			<input
				type="datetime-local"
				name="receivedAt"
				required
				defaultValue={local(new Date())}
				className={field}
			/>
		</label>
	);
}
export const value = (d: FormData, key: string) =>
	String(d.get(key) ?? "").trim();
