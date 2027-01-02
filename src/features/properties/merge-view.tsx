import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Dialog } from "../documents/dialog";
import { nameKey } from "../ownership/names";
import { button, field, link, type Party, primary } from "./editor";
import {
	findRecords,
	readMerges,
	rehearseMerge,
	saveMerge,
} from "./register.functions";

const words = (error: unknown) =>
	(error instanceof Error && error.message) ||
	"Could not confirm this change. Reload before trying again.";
const day = (at: Date | string) =>
	new Date(at).toLocaleDateString("en-US", { dateStyle: "medium" });

// Two records of one human, made into one. The record on this page stays.
export function Merge({
	party,
	parties,
	initial,
	panel,
	heading,
	done,
}: {
	party: Party;
	parties: readonly Party[];
	initial?: string;
	panel: string;
	heading: string;
	done: () => Promise<unknown>;
}) {
	const others = parties.filter((row) => row.id !== party.id);
	const [other, pick] = useState(
		others.some((row) => row.id === initial) ? (initial ?? "") : "",
	);
	// The merge itself, or one to undo.
	const [open, setOpen] = useState<"merge" | { undo: string } | null>(
		other ? "merge" : null,
	);
	const close = () => {
		if (busy) return;
		setError("");
		pick("");
		setOpen(null);
	};
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const client = useQueryClient();
	const merges = useQuery({
		queryKey: ["property-register", "merges", party.id],
		queryFn: () => readMerges({ data: party.id }),
		gcTime: 0,
		retry: false,
	});
	const pair = { survivorId: party.id, mergedId: other };
	const plan = useQuery({
		queryKey: ["property-register", "merge", party.id, other],
		queryFn: () => rehearseMerge({ data: pair }),
		enabled: !!other,
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: false,
	});
	async function save(
		event: FormEvent<HTMLFormElement>,
		change: { digest: string } | { id: string },
	) {
		event.preventDefault();
		if (busy) return;
		const reason = String(
			new FormData(event.currentTarget).get("reason") ?? "",
		);
		setBusy(true);
		setError("");
		try {
			await saveMerge({
				data:
					"id" in change
						? { action: "undo", reason, ...change }
						: { action: "merge", reason, ...pair, ...change },
			});
			pick("");
			setOpen(null);
			toast.success("id" in change ? "Merge undone" : "Records merged");
			await client.invalidateQueries({ queryKey: ["ownership"] });
			await done();
		} catch (error) {
			setError(words(error));
			await plan.refetch();
		} finally {
			setBusy(false);
		}
	}
	const key = nameKey(party.name);
	const alike = others.filter((row) => nameKey(row.name) === key);
	const rest = others.filter((row) => !alike.includes(row));
	const option = (row: Party) => (
		<option key={row.id} value={row.id}>
			{[row.name, row.email].filter(Boolean).join(" · ")}
		</option>
	);
	const reason = (label: string) => (
		<label className="grid gap-1">
			{label}
			<input
				name="reason"
				className={field}
				required
				minLength={3}
				maxLength={500}
			/>
		</label>
	);
	const view = other ? plan.data : undefined;
	return (
		<section className={`${panel} grid min-w-0 gap-3 text-sm`}>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className={heading}>Entered twice?</h2>
				<button
					type="button"
					className={button}
					disabled={!others.length}
					onClick={() => setOpen("merge")}
				>
					Merge with another record
				</button>
			</div>
			{open === "merge" && (
				<Dialog title={`Merge into ${party.name}`} wide close={close}>
					<div className="grid min-w-0 gap-3">
						<label className="grid gap-1">
							Another record of the same person
							<select
								className={field}
								value={other}
								disabled={busy}
								onChange={(event) => {
									setError("");
									pick(event.target.value);
								}}
							>
								<option value="">Choose</option>
								{alike.length > 0 && (
									<optgroup label="The same name">{alike.map(option)}</optgroup>
								)}
								<optgroup label="Everybody else">{rest.map(option)}</optgroup>
							</select>
						</label>
						{error && (
							<p role="alert" className="text-destructive">
								{error}
							</p>
						)}
						{other && plan.isPending && (
							<p role="status">Checking both records…</p>
						)}
						{other && plan.isError && <p role="alert">{words(plan.error)}</p>}
						{view && (
							<div className="grid min-w-0 gap-3 border-l-2 pl-3">
								<p>
									<strong className="font-medium">{view.survivor.name}</strong>{" "}
									stays and takes over what{" "}
									<strong className="font-medium">{view.merged.name}</strong>{" "}
									has. The second record leaves the roster.
								</p>
								<dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
									{view.moves.map((row) => (
										<div key={row.label} className="flex justify-between gap-3">
											<dt>{row.label}</dt>
											<dd className="tabular-nums">{row.count}</dd>
										</div>
									))}
									{!view.moves.length && (
										<p>Nothing refers to the second record.</p>
									)}
								</dl>
								{view.homes.length > 0 && (
									<ul className="grid gap-1">
										{view.homes.map((home) => (
											<li key={home.id}>
												{home.text}
												{home.folded &&
													" · both records have it, so it becomes one with the dates of both"}
											</li>
										))}
									</ul>
								)}
								{(view.fills.length > 0 || view.differs.length > 0) && (
									<dl className="grid gap-1">
										{view.fills.map((row) => (
											<div key={row.label}>
												<dt className="inline">{row.label}: </dt>
												<dd className="inline">{row.value}, taken over</dd>
											</div>
										))}
										{view.differs.map((row) => (
											<div key={row.label}>
												<dt className="inline">{row.label}: </dt>
												<dd className="inline">
													{row.stays} stays, {row.goes} goes
												</dd>
											</div>
										))}
									</dl>
								)}
								{view.account === "moves" && (
									<p>
										The account of the second record comes along. It opens the
										homes, bills and payments of both from then on.
									</p>
								)}
								{view.account === "gains" && (
									<p>
										The account of {view.survivor.name} opens the bills and
										payments of both from then on.
									</p>
								)}
								{view.hidden && (
									<p className="text-muted-foreground">
										Records in areas you cannot open move too. Their number is
										not shown here.
									</p>
								)}
								{view.refusals.length > 0 ? (
									<ul role="alert" className="grid gap-1 text-destructive">
										{view.refusals.map((text) => (
											<li key={text}>{text}</li>
										))}
									</ul>
								) : (
									<form
										className="grid gap-3"
										onSubmit={(event) => save(event, { digest: view.digest })}
									>
										{reason("How you know that they are one person")}
										<div className="flex flex-wrap gap-2">
											<button type="submit" className={primary} disabled={busy}>
												Merge the two records
											</button>
											<button
												type="button"
												className={button}
												disabled={busy}
												onClick={close}
											>
												Cancel
											</button>
										</div>
									</form>
								)}
							</div>
						)}
					</div>
				</Dialog>
			)}
			{!!merges.data?.length && (
				<ul className="divide-y">
					{merges.data.map((row) => (
						<li key={row.id} className="grid gap-2 py-2">
							<p>
								{row.name} was merged into this record by {row.by},{" "}
								{day(row.at)}. {row.reason}
							</p>
							{row.undoneAt ? (
								<p className="text-muted-foreground">
									Undone {day(row.undoneAt)}. {row.undoReason}
								</p>
							) : (
								<button
									type="button"
									className={`${button} justify-self-start`}
									onClick={() => setOpen({ undo: row.id })}
								>
									Undo this merge
								</button>
							)}
						</li>
					))}
				</ul>
			)}
			{open && open !== "merge" && (
				<Dialog title="Undo this merge" close={close}>
					<form
						className="grid gap-3"
						onSubmit={(event) => save(event, { id: open.undo })}
					>
						<p>
							Both records come back as they were. This works until something
							new is recorded for the person, such as a payment.
						</p>
						{reason("Reason")}
						{error && (
							<p role="alert" className="text-destructive">
								{error}
							</p>
						)}
						<button
							type="submit"
							className={`${primary} justify-self-start`}
							disabled={busy}
						>
							Undo
						</button>
					</form>
				</Dialog>
			)}
		</section>
	);
}

// For two names that count as one person, when the roster has a record of each.
export function MergeOffer({
	home,
	names,
}: {
	home: string;
	names: [string, string];
}) {
	const { data } = useQuery({
		queryKey: ["property-register", "pair", home, ...names],
		queryFn: () => findRecords({ data: { propertyId: home, names } }),
		gcTime: 0,
		retry: false,
	});
	if (!data) return null;
	return (
		<p>
			The roster has a record of each.{" "}
			<Link
				to="/app/properties"
				search={{ view: "people" }}
				state={{ record: data.one.id, from: data.two.id }}
				className={link}
			>
				Merge the two records
			</Link>
		</p>
	);
}
