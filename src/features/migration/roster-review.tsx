import { useState } from "react";
import { formatAmount } from "../accounting/journal";
import { button, input, primary } from "../accounting/style";
import { card, type Data, dollars, grid, small, text } from "./fields";
import { type Edit, kinds, relations } from "./input";

type Review = NonNullable<Data["review"]>;
type Row = Review["rows"][number];
type Version = { id: string; revision: number };
type Save = (value: Edit) => Promise<void>;
const line = "flex min-w-0 flex-wrap items-center gap-3";
const size = 20;
const counted = {
	records: "Rows read",
	lots: "Homes",
	people: "People",
	unowned: "Homes with no owner",
	skipped: "Rows left out",
};

function standing(row: Row) {
	if (row.decision?.kind === "skip") return "Left out";
	if (!row.name)
		return row.propertyId ? "Home on record" : "New home, no owner";
	if (row.present) return "On record";
	if (row.relation === "former")
		return row.propertyId ? "Former owner" : "New home · Former owner";
	const home = row.propertyId ? "Home on record" : "New home";
	return row.coOwner || row.join ? `${home} · Co-owner` : home;
}

export function RosterReview({
	plan,
	review,
	save,
}: {
	plan: Data["plans"][number];
	review: Review;
	save: Save;
}) {
	const [only, setOnly] = useState(review.unresolved > 0);
	const [page, setPage] = useState(0);
	const filtered = review.rows.filter((r) => !only || r.issues.length);
	const at = Math.min(page, Math.max(0, Math.ceil(filtered.length / size) - 1));
	const { controls } = review;
	const version = { id: plan.id, revision: plan.revision };
	if (plan.applied)
		return (
			<p>
				This mapping is applied. Its batch is in Import history. Undo the batch
				to change these rows.
			</p>
		);
	return (
		<section className="grid min-w-0 gap-3">
			<h3 className="font-semibold">Review rows</h3>
			<p className="tabular-nums">
				{Object.entries(counted)
					.map(
						([k, label]) =>
							`${label} ${controls[k as keyof typeof counted] ?? 0}`,
					)
					.join(" · ")}
				{controls.amount !== null &&
					` · Control amount ${formatAmount(BigInt(controls.amount))}`}
			</p>
			{review.unresolved > 0 && (
				<p className="font-medium text-destructive">
					{review.unresolved}{" "}
					{review.unresolved === 1 ? "row needs" : "rows need"} a decision or a
					better mapping.
				</p>
			)}
			<label>
				<input
					type="checkbox"
					checked={only}
					onChange={(e) => {
						setPage(0);
						setOnly(e.target.checked);
					}}
				/>{" "}
				Show only rows that need a decision
			</label>
			{filtered.slice(at * size, (at + 1) * size).map((r) => (
				<article key={`${r.key}-${plan.revision}`} className={card}>
					<div className={line}>
						<h4 className="font-semibold">{r.street || "No address"}</h4>
						<span className={small}>
							Row {r.number} · Lot ID {r.lot || "missing"}
							{r.numbered && !r.propertyId && " (numbered)"}
						</span>
						<span>{standing(r)}</span>
					</div>
					{r.name && (
						<p>
							{[
								r.name,
								r.relation && relations[r.relation],
								r.kind && kinds[r.kind],
								r.email,
								r.phone,
								r.mailing,
								r.startsOn && `From ${r.startsOn}`,
								r.endsOn && `Until ${r.endsOn}`,
							]
								.filter(Boolean)
								.join(" · ")}
						</p>
					)}
					{r.decision && (
						<p className={small}>
							{r.decision.reason} · In the source{" "}
							{[r.original.street, r.original.name].filter(Boolean).join(" · ")}
						</p>
					)}
					{r.notes.map((note) => (
						<p key={note} className={small}>
							{note}
						</p>
					))}
					{r.issues.length > 0 && (
						<p className="font-medium text-destructive">
							{r.issues.join(" · ")}
						</p>
					)}
					{!plan.confirmedAt && (
						<Decide
							row={r}
							contacts={review.contacts}
							save={save}
							version={version}
						/>
					)}
				</article>
			))}
			{filtered.length > size && (
				<div className={line}>
					<button
						type="button"
						className={button}
						disabled={!at}
						onClick={() => setPage(at - 1)}
					>
						Previous
					</button>
					<span className="tabular-nums">
						{at * size + 1}–{Math.min(filtered.length, (at + 1) * size)} of{" "}
						{filtered.length}
					</span>
					<button
						type="button"
						className={button}
						disabled={(at + 1) * size >= filtered.length}
						onClick={() => setPage(at + 1)}
					>
						Next
					</button>
				</div>
			)}
			{plan.confirmedAt ? (
				<div className={line}>
					<p>
						{review.changed
							? "The roster changed since you confirmed these rows."
							: "Rows confirmed. Rehearse the batch below."}
					</p>
					<button
						type="button"
						className={button}
						onClick={() => void save({ kind: "reopen", ...version })}
					>
						Review again
					</button>
				</div>
			) : (
				<Confirm review={review} save={save} version={version} />
			)}
		</section>
	);
}

function Decide({
	row: r,
	contacts,
	save,
	version,
}: {
	row: Row;
	contacts: Review["contacts"];
	save: Save;
	version: Version;
}) {
	const [skip, setSkip] = useState(r.decision?.kind === "skip");
	const [relation, setRelation] = useState(r.relation ?? "owner");
	const merged = r.candidates.find((c) => c.person === r.person);
	const roster = r.candidates.filter((c) => c.id);
	const nobody = r.candidates.length
		? "A different person with the same name or email"
		: "Nobody on the roster";
	return (
		<details>
			<summary className="cursor-pointer">
				{r.issues.length ? "Decide" : "Change"}
			</summary>
			<form
				className="mt-3 grid gap-3"
				onSubmit={(e) => {
					e.preventDefault();
					const d = new FormData(e.currentTarget);
					const reason = text(d, "reason");
					const who = text(d, "who");
					const twin = r.candidates.find((c) => who === `row:${c.row}`);
					void save({
						kind: "decide",
						...version,
						row: r.key,
						decision: skip
							? { kind: "skip", reason }
							: {
									kind: "include",
									reason,
									lot: text(d, "lot"),
									street: text(d, "street"),
									name: text(d, "name"),
									person: twin?.person ?? text(d, "person"),
									match: who.startsWith("roster:") ? who.slice(7) : null,
									...(who === "new" && r.candidates.length
										? { separate: true as const }
										: {}),
									...(relation === "former" && text(d, "ends")
										? { ends: text(d, "ends") }
										: {}),
									party: text(d, "party") as keyof typeof kinds,
									relation: text(d, "relation") as keyof typeof relations,
									...(d.has("join") ? { join: true as const } : {}),
								},
					});
				}}
			>
				<label>
					Decision
					<select
						className={input}
						value={skip ? "skip" : "include"}
						onChange={(e) => setSkip(e.target.value === "skip")}
					>
						<option value="include">Import this row</option>
						<option value="skip">Leave this row out</option>
					</select>
				</label>
				{!skip && (
					<>
						<div className={grid}>
							<label>
								Street address
								<input
									className={input}
									name="street"
									required
									maxLength={500}
									defaultValue={r.street}
								/>
							</label>
							<label>
								Lot ID
								<input
									className={input}
									name="lot"
									maxLength={64}
									defaultValue={r.numbered ? "" : r.lot}
									placeholder={r.numbered ? r.lot : undefined}
								/>
							</label>
							<label>
								Name
								<input
									className={input}
									name="name"
									maxLength={200}
									defaultValue={r.name}
								/>
							</label>
							<label>
								Same person as
								<select
									className={input}
									name="who"
									required
									defaultValue={
										r.match
											? `roster:${r.match}`
											: merged
												? `row:${merged.row}`
												: r.separate || !r.candidates.length
													? "new"
													: ""
									}
								>
									{r.candidates.length > 0 && <option value="">Choose…</option>}
									{r.candidates.map((c) => (
										<option
											key={c.id ?? c.row}
											value={c.id ? `roster:${c.id}` : `row:${c.row}`}
										>
											{[
												c.name,
												c.home,
												c.id ? "On the roster" : `Row ${c.number}`,
											]
												.filter(Boolean)
												.join(" · ")}
										</option>
									))}
									<option value="new">{nobody}</option>
									{contacts
										.filter((c) => !roster.some((o) => o.id === c.id))
										.map((c) => (
											<option value={`roster:${c.id}`} key={c.id}>
												{[c.name, c.email].filter(Boolean).join(" · ")}
											</option>
										))}
								</select>
							</label>
							<label>
								Relationship
								<select
									className={input}
									name="relation"
									value={relation}
									onChange={(e) =>
										setRelation(e.target.value as keyof typeof relations)
									}
								>
									{Object.entries(relations).map(([id, label]) => (
										<option key={id} value={id}>
											{label}
										</option>
									))}
								</select>
							</label>
							{relation === "former" && (
								<label>
									Ownership ended on
									<input
										className={input}
										type="date"
										name="ends"
										required
										defaultValue={r.endsOn ?? ""}
									/>
								</label>
							)}
							<label>
								Party type
								<select
									className={input}
									name="party"
									defaultValue={r.kind ?? "individual"}
								>
									{Object.entries(kinds).map(([id, label]) => (
										<option key={id} value={id}>
											{label}
										</option>
									))}
								</select>
							</label>
							<label>
								Person ID in the source
								<input
									className={input}
									name="person"
									maxLength={128}
									defaultValue={merged ? r.original.person : r.person}
								/>
							</label>
						</div>
						{r.owners.length > 0 && (
							<label>
								<input type="checkbox" name="join" defaultChecked={r.join} />{" "}
								Add as a co-owner beside {r.owners.join(", ")}
							</label>
						)}
					</>
				)}
				<label>
					Reason
					<input className={input} required name="reason" maxLength={200} />
				</label>
				<button className={`${button} justify-self-start`} type="submit">
					Save decision
				</button>
			</form>
		</details>
	);
}

function Confirm({
	review,
	save,
	version,
}: {
	review: Review;
	save: Save;
	version: Version;
}) {
	const { controls } = review;
	const [notice, setNotice] = useState("");
	return (
		<form
			className={card}
			onSubmit={(event) => {
				event.preventDefault();
				const d = new FormData(event.currentTarget);
				const count = (key: string) => Number(text(d, key));
				const amount =
					controls.amount === null ? null : dollars(text(d, "amount"));
				if (controls.amount !== null && amount === null)
					return setNotice("Enter the control amount in dollars and cents.");
				setNotice("");
				void save({
					kind: "confirm",
					...version,
					snapshot: review.snapshot,
					controls: {
						records: count("records"),
						lots: count("lots"),
						people: count("people"),
						unowned: count("unowned"),
						skipped: count("skipped"),
						amount: amount === null ? null : String(amount),
					},
				});
			}}
		>
			<h4 className="font-semibold">Compare with your source</h4>
			<p className={small}>
				Count these in the original, not on this page. The rows are confirmed
				only if both agree.
			</p>
			<div className={`${grid} lg:grid-cols-3`}>
				{Object.entries(counted).map(([k, label]) => (
					<label key={k}>
						{label}
						<input name={k} required type="number" min="0" className={input} />
					</label>
				))}
				{controls.amount !== null && (
					<label>
						Control amount (USD)
						<input
							name="amount"
							required
							inputMode="decimal"
							className={input}
						/>
					</label>
				)}
			</div>
			{notice && <p role="alert">{notice}</p>}
			<button
				disabled={review.unresolved > 0}
				type="submit"
				className={`${primary} justify-self-start`}
			>
				Confirm rows
			</button>
		</form>
	);
}
