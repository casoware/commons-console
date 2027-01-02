import { useState } from "react";
import { DialogButton } from "#/components/dialog";
import { fileOf } from "#/features/references/names";
import { RecordLink } from "#/features/references/reference";
import { EvidenceField } from "../documents/evidence-field";
import { local, time, timezone } from "../meetings/controls";
import { button, field, flow, primary } from "../site/published";
import { type Contest, type Data, Note, Save, value } from "./controls";
import { type PublishedResult, settled, ties } from "./model";

type Certificate = Data["certificates"][number];
type Has = (right: string) => boolean;
const number = "w-full rounded-lg border bg-background px-3 py-2 tabular-nums";

export function Totals({
	totals,
	selected = [],
}: {
	totals: { name: string; votes: number }[];
	selected?: string[];
}) {
	return (
		<table className="w-full max-w-md">
			<tbody>
				{totals.map((total) => (
					<tr key={total.name} className="border-t">
						<th scope="row" className="py-1 pr-3 text-left font-normal">
							{total.name}{" "}
							{selected.includes(total.name) && (
								<strong className="ml-2">Selected</strong>
							)}
						</th>
						<td className="py-1 text-right tabular-nums">{total.votes}</td>
					</tr>
				))}
			</tbody>
		</table>
	);
}
// On the record of a meeting and on the calendar.
export function PublishedResults({
	results,
}: {
	results: (PublishedResult & { id: string })[];
}) {
	return results.map((result) => (
		<section key={result.id} className="space-y-1">
			<p>
				<RecordLink className="font-medium underline" id={result.id}>
					{result.title}
				</RecordLink>{" "}
				·{" "}
				{result.binding
					? result.method === "outside"
						? "Secret ballot, counted outside"
						: "Recorded vote"
					: "Nonbinding poll"}{" "}
				· {result.quorum ? "Quorum met" : "No quorum"}
			</p>
			<Totals totals={result.totals} selected={result.selected} />
			{result.undecided.length > 0 && (
				<p>Tied · {result.undecided.join(", ")}</p>
			)}
		</section>
	));
}

export function Outcome({
	data,
	row,
	has,
}: {
	data: Data;
	row: Contest;
	has: Has;
}) {
	const tallies = data.tally.filter((t) => t.contestId === row.id);
	const [latest] = tallies;
	const { question: q, rules: r, id } = row;
	const outside = row.method === "outside";
	if (!latest) return null;
	const { result } = latest;
	const { selected, undecided, decision } = settled(result, latest.decisions);
	const places = q.seats - result.winners.length;
	const certificate = data.certificates.find(
		(c) => c.id === latest.certificateId,
	);
	return (
		<section className={`surface text-sm ${flow}`}>
			<h3 className="font-semibold">
				{row.certifiedAt ? "Certified" : "Count"} ·{" "}
				{result.quorum ? "Quorum met" : "No quorum"} ·{" "}
				{certificate
					? `${certificate.returned} returned of ${certificate.issued} issued · ${certificate.spoiled} spoiled · ${certificate.abstained} blank or abstaining`
					: `${result.abstentions} abstained`}
			</h3>
			<Totals totals={result.totals} selected={selected} />
			{q.kind === "election" && (
				<p>
					{selected.length} of {q.seats} {q.seats === 1 ? "seat" : "seats"}{" "}
					filled
				</p>
			)}
			{!selected.length && !undecided.length && <p>Nobody selected</p>}
			{undecided.length > 0 && (
				<p className="font-medium">
					Tied for {places} {places === 1 ? "position" : "positions"} ·{" "}
					{undecided.join(", ")} · {ties[r.tie]}
				</p>
			)}
			{decision && (
				<p>
					Tie between {decision.tied.join(", ")} · {decision.decidedBy} chose{" "}
					{decision.chosen.join(", ")} · {decision.note}
				</p>
			)}
			{undecided.length > 0 &&
				result.quorum &&
				r.tie === "chair" &&
				has("certify") && (
					<DialogButton label="Record the decision">
						<Save
							label="Record the decision"
							create={(d) => ({
								action: "break tie",
								id,
								chosen: d.getAll("chosen").map(String),
								decidedBy: value(d, "decidedBy"),
								note: value(d, "note"),
							})}
						>
							<fieldset className="w-full">
								<legend>
									The chair chose {places} of the {undecided.length} tied
								</legend>
								{undecided.map((name) => (
									<label key={name} className="mr-4 inline-block">
										<input type="checkbox" name="chosen" value={name} /> {name}
									</label>
								))}
							</fieldset>
							<label>
								Decided by
								<input
									name="decidedBy"
									required
									maxLength={240}
									className={field}
								/>
							</label>
							<Note label="How, and under which rule" />
						</Save>
					</DialogButton>
				)}
			{!outside && (
				<p>
					{tallies.length} counts · Last {latest.at.toLocaleString()}
				</p>
			)}
			<a className={button} href={fileOf("vote-results", id)}>
				Results PDF
			</a>
			{!outside && row.status === "locked" && row.binding && has("certify") && (
				<DialogButton label="Certify outcome" className={primary}>
					<Save
						label="Certify outcome"
						create={(d) => ({ action: "certify", id, note: value(d, "note") })}
					>
						<Note label="Certification and exceptions" />
					</Save>
				</DialogButton>
			)}
		</section>
	);
}

function Figures({ row, c }: { row: Contest; c: Certificate }) {
	return (
		<>
			<p className="tabular-nums">
				{c.issued} issued · {c.returned} returned · {c.spoiled} spoiled ·{" "}
				{c.abstained} blank or abstaining
			</p>
			<Totals
				totals={row.question.options.map((o, i) => ({
					name: o.name,
					votes: c.totals[i],
				}))}
			/>
			<p>
				Counted {c.countedAt.toLocaleString()} by{" "}
				{c.tellers.map((t) => `${t.name} (${t.role})`).join(", ")}
			</p>
			<p className="whitespace-pre-line">{c.procedure}</p>
			{c.note && <p>Explanation · {c.note}</p>}
			{c.evidenceId && (
				<a className="underline" href={fileOf("documents", c.evidenceId)}>
					{c.evidenceName}
				</a>
			)}
		</>
	);
}
export function Certificates({
	data,
	row,
	has,
}: {
	data: Data;
	row: Contest;
	has: Has;
}) {
	const mine = data.certificates.filter((c) => c.contestId === row.id);
	const pending = mine.find((c) => !c.confirmedAt && !c.rejectedAt);
	const current = mine.find((c) => c.confirmedAt);
	const live = data.live.find((x) => x.id === row.id);
	const enter =
		has("count") &&
		!pending &&
		(row.status === "locked" || row.status === "certified");
	const earlier = mine.filter((c) => c !== pending && c !== current);
	return (
		<>
			{pending && (
				<section className={`${flow} border-l-4 border-warning pl-3 text-sm`}>
					<h3 className="font-semibold">
						{pending.correctsId ? "Correction" : "Certificate"} waiting for a
						second person · Entered by {pending.enteredBy}
					</h3>
					<Figures row={row} c={pending} />
					{has("certify") && !pending.mine && (
						<DialogButton label="Confirm certificate" className={primary}>
							<Save
								label="Confirm certificate"
								create={() => ({
									action: "confirm certificate",
									id: row.id,
									certificateId: pending.id,
									checked: true,
								})}
							>
								<label>
									<input type="checkbox" required /> I opened the signed file,
									and every figure and name above is the same. This cannot be
									changed afterwards.
								</label>
							</Save>
						</DialogButton>
					)}
					{pending.mine && (
						<p>Somebody else who may certify has to confirm it.</p>
					)}
					{(has("certify") || pending.mine) && (
						<DialogButton label={pending.mine ? "Withdraw" : "Reject"}>
							<Save
								label={pending.mine ? "Withdraw" : "Reject"}
								create={(d) => ({
									action: "reject certificate",
									id: row.id,
									certificateId: pending.id,
									note: value(d, "note"),
								})}
							>
								<Note label="What is wrong" />
							</Save>
						</DialogButton>
					)}
				</section>
			)}
			{current && (
				<details>
					<summary className="cursor-pointer font-medium">
						{current.correctsId ? "Corrected certificate" : "Certificate"} ·{" "}
						{current.confirmedAt?.toLocaleDateString()}
					</summary>
					<div className="space-y-2 pt-2">
						{current.confirmedBy && (
							<p>
								Entered by {current.enteredBy} · Confirmed by{" "}
								{current.confirmedBy}
							</p>
						)}
						<Figures row={row} c={current} />
					</div>
				</details>
			)}
			{enter && (
				<DialogButton
					label={current ? "Enter a correction" : "Enter the certificate"}
					className={current ? undefined : primary}
					wide
				>
					<Entry
						{...{ data, row, current }}
						register={live && { issued: live.issued, returned: live.voted }}
					/>
				</DialogButton>
			)}
			{earlier.length > 0 && (
				<details>
					<summary className="cursor-pointer">
						Earlier certificates · {earlier.length}
					</summary>
					{earlier.map((c) => (
						<div key={c.id} className="space-y-2 border-t py-2">
							<p className="font-medium">
								{c.rejectedAt ? "Rejected" : "Replaced by a correction"} ·{" "}
								{c.createdAt.toLocaleDateString()} {c.rejection}
							</p>
							<Figures row={row} c={c} />
						</div>
					))}
				</details>
			)}
		</>
	);
}
function Entry({
	data,
	row,
	current,
	register,
}: {
	data: Data;
	row: Contest;
	current?: Certificate;
	register?: { issued: number; returned: number };
}) {
	const [tellers, setTellers] = useState(2);
	const [sum, setSum] = useState(0);
	const amount = (d: FormData, key: string) => Number(value(d, key) || "x");
	return (
		<Save
			grid
			label={current ? "Save correction" : "Save for confirmation"}
			done={() => setSum(0)}
			create={(d) => ({
				action: "certificate",
				id: row.id,
				totals: row.question.options.map((_, i) => amount(d, `total${i}`)),
				issued: amount(d, "issued"),
				returned: amount(d, "returned"),
				spoiled: amount(d, "spoiled"),
				abstained: amount(d, "abstained"),
				tellers: Array.from({ length: tellers }, (_, i) => ({
					name: value(d, `teller${i}`),
					role: value(d, `role${i}`),
				})).filter((t) => t.name || t.role),
				method: value(d, "method"),
				countedAt: time(value(d, "countedAt")),
				evidenceId: value(d, "evidence"),
				corrects: current?.id,
				note: value(d, "note") || undefined,
			})}
		>
			<p className="sm:col-span-2">
				Copy the figures from the signed certificate. Totals only: leave out
				homes, and anything about one ballot. Times in {timezone()}.
			</p>
			<fieldset
				className="grid grid-cols-2 gap-3 sm:col-span-2 sm:grid-cols-4"
				onInput={(event) =>
					setSum(
						[
							...event.currentTarget.querySelectorAll<HTMLInputElement>(
								"[data-total]",
							),
						].reduce((all, box) => all + (Number(box.value) || 0), 0),
					)
				}
			>
				<legend className="mb-1">
					Votes for each option · <output>{sum}</output> in total
				</legend>
				{row.question.options.map((option, i) => (
					<label key={option.name}>
						{option.name}
						<input
							data-total
							name={`total${i}`}
							type="number"
							min={0}
							required
							className={number}
						/>
					</label>
				))}
			</fieldset>
			<fieldset className="grid grid-cols-2 gap-3 sm:col-span-2 sm:grid-cols-4">
				<legend className="mb-1">
					Ballots
					{register &&
						` · The register shows ${register.issued} issued and ${register.returned} returned`}
				</legend>
				{(
					[
						["issued", "Issued"],
						["returned", "Returned"],
						["spoiled", "Spoiled"],
						["abstained", "Blank or abstaining"],
					] as const
				).map(([name, label]) => (
					<label key={name}>
						{label}
						<input
							name={name}
							type="number"
							min={0}
							required
							className={number}
						/>
					</label>
				))}
			</fieldset>
			<fieldset className="space-y-2 sm:col-span-2">
				<legend>Tellers</legend>
				{Array.from({ length: tellers }, (_, i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: rows are only added
					<div key={i} className="grid gap-3 sm:grid-cols-2">
						<label>
							Name
							<input
								name={`teller${i}`}
								required={!i}
								maxLength={240}
								className={field}
							/>
						</label>
						<label>
							Role
							<input
								name={`role${i}`}
								required={!i}
								maxLength={240}
								placeholder="Independent teller"
								className={field}
							/>
						</label>
					</div>
				))}
				<button
					type="button"
					className={button}
					disabled={tellers >= 12}
					onClick={() => setTellers(tellers + 1)}
				>
					Add a teller
				</button>
			</fieldset>
			<label>
				How the ballots were counted
				<textarea name="method" required maxLength={2500} className={field} />
			</label>
			<label>
				{current ? "Why the earlier one is corrected" : "Explanation"}
				<textarea
					name="note"
					required={!!current}
					maxLength={2500}
					placeholder={
						current
							? undefined
							: "Needed if the figures differ from the register"
					}
					className={field}
				/>
			</label>
			<label>
				Count finished
				<input
					type="datetime-local"
					name="countedAt"
					required
					defaultValue={local(new Date())}
					className={field}
				/>
			</label>
			<EvidenceField
				kind="certificate"
				label="Signed certificate"
				name="evidence"
				empty="Select"
				required
				options={data.certificateFiles}
				className={field}
			/>
		</Save>
	);
}
