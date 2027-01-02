import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Actions, useClose, useInWindow } from "#/components/dialog";
import { RecordLink } from "#/features/references/reference";
import { confirmed } from "../account/confirm";
import { local } from "../meetings/controls";
import { button, field, panel, primary } from "../site/published";
import { type Input, input, type Reason } from "./model";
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
				<RecordLink
					id={v.id}
					className="block font-semibold underline"
					key={v.id}
				>
					{v.binding
						? v.method === "outside"
							? "Secret ballot open"
							: "Recorded vote open"
						: "Nonbinding poll"}{" "}
					· {v.title}
				</RecordLink>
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
	const close = useClose();
	const inWindow = useInWindow();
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
					close();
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
				<Actions>
					<button type="submit" className={inWindow ? primary : button}>
						{label}
					</button>
				</Actions>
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
// About one home. A contest counted outside offers fixed reasons, so that
// nobody writes down how a home voted.
const reasonsFor = {
	decide: [
		"authority confirmed",
		"ownership record checked",
		"standing confirmed",
		"authority disputed",
		"not entitled under the adopted rule",
	],
	paper: ["signed paper on file", "identity checked", "authority confirmed"],
	revoke: ["withdrawn in writing", "authority changed", "marked by mistake"],
	checkin: ["identity checked"],
	void: [
		"lost or not delivered",
		"spoiled and handed back unread",
		"not used before online voting closed",
		"authority changed",
		"marked by mistake",
	],
} satisfies Record<string, Reason[]>;
export function ReasonField({
	about,
	label = "Reason",
}: {
	about: keyof typeof reasonsFor;
	label?: string;
}) {
	return (
		<label>
			{label}
			<select name="reason" required className={field} defaultValue="">
				<option value="" disabled>
					Select
				</option>
				{reasonsFor[about].map((reason) => (
					<option key={reason}>{reason}</option>
				))}
			</select>
		</label>
	);
}
export function Why({
	row,
	about,
	label,
}: {
	row: Contest;
	about: keyof typeof reasonsFor;
	label?: string;
}) {
	return row.method === "outside" ? (
		<ReasonField about={about} />
	) : (
		<Note label={label} />
	);
}
export const reasonOf = (d: FormData) => value(d, "reason") as Reason;
export const why = (row: Contest, d: FormData) =>
	row.method === "outside"
		? { reason: reasonOf(d) }
		: { note: value(d, "note") };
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
