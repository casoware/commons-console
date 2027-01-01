import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Filter } from "#/components/section";
import { button, field } from "#/features/site/published";
import { type HeldAction, type HeldKind, kinds, neverSent } from "./model";
import { changeHeld, listHeld } from "./outbound.functions";

export function HeldList({ kind }: { kind?: HeldKind }) {
	const navigate = useNavigate();
	const [q, setQ] = useState("");
	const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const last = useRef<number>(undefined);
	const query = useQuery({
		queryKey: ["mail-limits", "held", kind, q],
		queryFn: () => listHeld({ data: { kind, q } }),
		placeholderData: (previous) => previous,
		gcTime: 0,
		refetchInterval: 60000,
		retry: false,
	});
	const data = query.data;
	if (query.isError) return <p role="alert">Held mail unavailable.</p>;
	if (!data?.allowed) return null;
	const { rows, matching } = data;
	const selected = rows.filter((row) => chosen.has(row.id));
	const sendable = selected.filter((row) => !neverSent(row.kind));
	function filter(change: () => void) {
		change();
		setChosen(new Set());
		last.current = undefined;
	}
	// Shift extends the last choice, as in any list.
	function choose(index: number, on: boolean, range: boolean) {
		const from = range && last.current !== undefined ? last.current : index;
		last.current = index;
		const next = new Set(chosen);
		for (const row of rows.slice(
			Math.min(from, index),
			Math.max(from, index) + 1,
		))
			if (on) next.add(row.id);
			else next.delete(row.id);
		setChosen(next);
	}
	async function change(action: HeldAction["action"], ids: string[]) {
		if (busy || !ids.length) return;
		if (
			!window.confirm(
				action === "release"
					? `Send ${ids.length} held ${ids.length === 1 ? "message" : "messages"} now, also to addresses that are not allowed?`
					: `Discard ${ids.length} held ${ids.length === 1 ? "message" : "messages"}? They will not be sent.`,
			)
		)
			return;
		setBusy(true);
		setMessage("");
		try {
			const { done, left } = await changeHeld({ data: { action, ids } });
			setMessage(
				`${done} ${action === "release" ? "released for delivery" : "discarded"}.${left ? ` ${left} could not be changed, because the record they belong to changed. Discard them.` : ""}`,
			);
			setChosen(new Set());
		} catch {
			setMessage("Could not confirm. Check the list before trying again.");
		} finally {
			await query.refetch();
			setBusy(false);
		}
	}
	const total = data.kinds.reduce((sum, row) => sum + row.count, 0);
	return (
		<section className="min-w-0 space-y-3 text-sm">
			{message && <p role="status">{message}</p>}
			{!total ? (
				<p>No messages are held.</p>
			) : (
				<>
					<p>
						Not sent, because mail is limited to allowed addresses. A released
						message goes out only if its sender may still send it and the
						recipients did not change.
					</p>
					<div className="flex flex-wrap items-end gap-3">
						<label className="block min-w-0 max-w-md flex-1 basis-48">
							Recipient or subject
							<input
								className={field}
								type="search"
								maxLength={120}
								value={q}
								onChange={(event) => filter(() => setQ(event.target.value))}
							/>
						</label>
						<Filter
							label="Type"
							value={kind ?? ""}
							choices={[
								{ id: "" as const, label: "All types", count: total },
								...data.kinds.map((row) => ({
									id: row.kind,
									label: kinds[row.kind].label,
									count: row.count,
								})),
							]}
							onChange={(key) =>
								void navigate({
									to: "/app/operations",
									search: { view: "held", kind: key || undefined },
								})
							}
						/>
					</div>
					<fieldset disabled={busy} className="min-w-0 space-y-3">
						<div className="flex flex-wrap items-center gap-2">
							<label className="mr-auto">
								<input
									type="checkbox"
									checked={!!rows.length && selected.length === rows.length}
									onChange={(event) =>
										setChosen(
											new Set(
												event.target.checked ? rows.map((row) => row.id) : [],
											),
										)
									}
								/>{" "}
								Select all {rows.length} shown
								{matching > rows.length && ` of ${matching}`}
							</label>
							<button
								type="button"
								className={button}
								disabled={!sendable.length}
								onClick={() =>
									change(
										"release",
										sendable.map((row) => row.id),
									)
								}
							>
								Release {sendable.length || ""}
							</button>
							<button
								type="button"
								className={button}
								disabled={!selected.length}
								onClick={() =>
									change(
										"discard",
										selected.map((row) => row.id),
									)
								}
							>
								Discard {selected.length || ""}
							</button>
						</div>
						{selected.length > sendable.length && (
							<p>
								{selected.length - sendable.length} of the selected messages
								cannot be released, only discarded.
							</p>
						)}
						<ul className="divide-y border-t">
							{rows.map((row, index) => {
								const never = neverSent(row.kind);
								return (
									<li key={row.id} className="py-2">
										<label className="flex min-w-0 items-start gap-3">
											<input
												className="mt-1"
												type="checkbox"
												checked={chosen.has(row.id)}
												onChange={(event) =>
													choose(
														index,
														event.target.checked,
														(event.nativeEvent as MouseEvent).shiftKey === true,
													)
												}
											/>
											<span className="min-w-0">
												<strong>{kinds[row.kind].label}</strong> · {row.subject}
												<br />
												To {row.recipients.join(", ")}
												{row.recipients.length > 1 &&
													` · ${row.blocked} not allowed`}
												<br />
												<span className="text-muted-foreground">
													{new Date(row.updatedAt).toLocaleString("en-US")}
													{row.attempts > 1 &&
														` · Tried ${row.attempts} times since ${new Date(row.createdAt).toLocaleString("en-US")}`}
													{never && ` · ${never}`}
												</span>
											</span>
										</label>
									</li>
								);
							})}
						</ul>
						{!rows.length && <p>No held message matches.</p>}
					</fieldset>
				</>
			)}
		</section>
	);
}
