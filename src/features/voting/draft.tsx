import { useState } from "react";
import { local, time, timezone } from "../meetings/controls";
import { button, field } from "../site/published";
import { type Contest, type Data, Save, value } from "./controls";
import {
	bases,
	channels,
	type Fraction,
	type Method,
	named,
	noMinimum,
	papers,
	type Question,
	type Rules,
	thresholds,
} from "./model";

function Threshold({ rule }: { rule?: Fraction }) {
	const known = rule && named(rule)?.name;
	const [choice, setChoice] = useState(known ?? (rule ? "custom" : ""));
	return (
		<>
			<label>
				Approval needed
				<select
					required
					name="approval"
					className={field}
					value={choice}
					onChange={(e) => setChoice(e.target.value)}
				>
					<option value="">Select</option>
					{thresholds.map(({ name, rule }) => (
						<option key={name} value={name}>
							{rule.numerator
								? `${name} · ${rule.comparison} ${rule.numerator}/${rule.denominator}`
								: `${name} · most votes win`}
						</option>
					))}
					<option value="custom">Custom fraction</option>
				</select>
			</label>
			{choice === "custom" && (
				<fieldset className="flex flex-wrap items-end gap-3">
					<legend>Custom fraction</legend>
					<label>
						Comparison
						<select
							name="comparison"
							className={field}
							defaultValue={rule?.comparison}
						>
							<option>at least</option>
							<option>more than</option>
						</select>
					</label>
					<label>
						Numerator
						<input
							name="numerator"
							type="number"
							min={0}
							max={10000}
							required
							className={field}
							defaultValue={rule?.numerator}
						/>
					</label>
					<label>
						Denominator
						<input
							name="denominatorOf"
							type="number"
							min={1}
							max={10000}
							required
							className={field}
							defaultValue={rule?.denominator}
						/>
					</label>
				</fieldset>
			)}
		</>
	);
}
export function Draft({ data, prior }: { data: Data; prior?: Contest }) {
	const q = prior?.question,
		r = prior?.rules;
	const [kind, setKind] = useState<Question["kind"]>(q?.kind ?? "resolution");
	const [method, setMethod] = useState<Method>(prior?.method ?? "recorded");
	const [wanted, setCumulative] = useState(!!q?.cumulative);
	const outside = method === "outside";
	const cumulative = wanted && kind === "election";
	const [keys] = useState(() =>
		Array.from({ length: 40 }, () => crypto.randomUUID()),
	);
	const [options, setOptions] = useState(q?.options.length ?? 2);
	return (
		<details className="space-y-3">
			<summary className="cursor-pointer font-semibold">
				{prior ? "Replace with a new draft revision" : "New contest"}
			</summary>
			<p>
				Use adopted rules for binding business. Each home has one entitlement.
				Board questions use the named board register. Times in {timezone()}.
				{outside &&
					" The application keeps who received and returned a ballot, and the tellers' certificate. It never asks for a choice."}
			</p>
			<Save
				grid
				label="Save draft"
				create={(d) => {
					const text = (key: string) => value(d, key);
					return {
						action: "draft",
						mode: method,
						binding: text("binding") === "binding",
						meetingId: text("meetingId"),
						replaces: prior?.id,
						question: {
							title: text("title"),
							description: text("description"),
							kind,
							seats: kind === "election" ? Number(text("seats")) : 1,
							limit:
								kind === "resolution"
									? 1
									: cumulative
										? options
										: Number(text("limit")),
							cumulative: cumulative || undefined,
							options:
								kind === "resolution"
									? [
											{ name: "Yes", biography: "" },
											{ name: "No", biography: "" },
										]
									: Array.from({ length: options }, (_, i) => ({
											name: text(`option${i}`),
											biography: text(`bio${i}`),
										})),
						},
						rules: {
							electorate: text("electorate") as Rules["electorate"],
							authority: text("authority"),
							cutoff: text("cutoff"),
							opens: time(text("opens")),
							closes: time(text("closes")),
							quorum: Number(text("quorum")),
							presence: text("presence") as Rules["presence"],
							abstentionCounts: outside || text("abstain") === "include",
							standing: text("standing") === "review" ? "review" : undefined,
							threshold: cumulative
								? noMinimum
								: (thresholds.find((t) => t.name === text("approval"))
										?.rule ?? {
										numerator: Number(text("numerator")),
										denominator: Number(text("denominatorOf")),
										comparison: text("comparison") as Fraction["comparison"],
									}),
							denominator: cumulative
								? "decisive"
								: (text("denominator") as Rules["denominator"]),
							tie: cumulative ? "chair" : (text("tie") as Rules["tie"]),
							proxy: text("proxy") as Rules["proxy"],
							joint: text("joint") as Rules["joint"],
							representatives: text("reps") === "allow",
							channels: d.getAll("channel") as Rules["channels"],
						},
					};
				}}
			>
				<label>
					Meeting
					<select
						className={field}
						name="meetingId"
						required
						defaultValue={prior?.meetingId}
					>
						{data.events
							.filter((e) => !prior || e.id === prior.meetingId)
							.map((e) => (
								<option value={e.id} key={e.id}>
									{e.title} · {e.startsAt.toLocaleDateString()}
								</option>
							))}
					</select>
				</label>
				<label>
					Ballots
					<select
						className={field}
						value={method}
						onChange={(e) => setMethod(e.target.value as Method)}
					>
						<option value="recorded">Recorded here, can be traced</option>
						<option value="outside">
							Secret, cast and counted outside the application
						</option>
					</select>
				</label>
				<label>
					Effect
					<select
						name="binding"
						className={field}
						defaultValue={prior?.binding ? "binding" : "poll"}
					>
						<option value="poll">Nonbinding poll</option>
						<option value="binding">Binding vote</option>
					</select>
				</label>
				<label>
					Title
					<input
						className={field}
						name="title"
						required
						maxLength={240}
						defaultValue={q?.title}
					/>
				</label>
				<label>
					Question type
					<select
						className={field}
						value={kind}
						onChange={(e) => setKind(e.target.value as Question["kind"])}
					>
						<option value="resolution">Resolution · Yes or No</option>
						<option value="election">Election</option>
						<option value="choice">Multiple choice</option>
					</select>
				</label>
				<label className="sm:col-span-2">
					Question
					<textarea
						className={field}
						required
						name="description"
						defaultValue={q?.description}
					/>
				</label>
				{kind !== "resolution" && (
					<>
						{kind === "election" && (
							<label>
								Open seats
								<input
									className={field}
									name="seats"
									type="number"
									min={1}
									max={options}
									required
									defaultValue={q?.seats}
								/>
							</label>
						)}
						{kind === "election" && (
							<label>
								Votes per ballot
								<select
									className={field}
									value={cumulative ? "cumulative" : "each"}
									onChange={(e) =>
										setCumulative(e.target.value === "cumulative")
									}
								>
									<option value="each">One for each nominee chosen</option>
									<option value="cumulative">
										Cumulative · one per open seat, spread freely
									</option>
								</select>
							</label>
						)}
						{!cumulative && (
							<label>
								Selection limit
								<input
									className={field}
									name="limit"
									type="number"
									min={1}
									max={options}
									required
									defaultValue={q?.limit}
								/>
							</label>
						)}
						{Array.from({ length: options }, (_, i) => (
							<div key={keys[i]} className="space-y-1">
								<label>
									{kind === "election" ? "Nominee" : "Option"} {i + 1}
									<input
										name={`option${i}`}
										className={field}
										required
										defaultValue={q?.kind === kind ? q.options[i]?.name : ""}
									/>
								</label>
								{kind === "election" && (
									<label>
										Biography
										<textarea
											required
											className={field}
											name={`bio${i}`}
											defaultValue={q?.options[i]?.biography}
										/>
									</label>
								)}
							</div>
						))}
						<div className="flex flex-wrap gap-2 sm:col-span-2">
							<button
								type="button"
								className={button}
								onClick={() => setOptions(options + 1)}
								disabled={options >= 40}
							>
								Add option
							</button>
							<button
								type="button"
								className={button}
								onClick={() => setOptions(options - 1)}
								disabled={options <= 2}
							>
								Remove last
							</button>
						</div>
					</>
				)}
				<label>
					Electorate
					<select
						required
						name="electorate"
						className={field}
						defaultValue={r?.electorate}
					>
						<option value="">Select</option>
						<option value="membership">Properties</option>
						<option value="board">Board only</option>
					</select>
				</label>
				<label>
					Eligibility cutoff
					<input
						type="date"
						name="cutoff"
						className={field}
						required
						defaultValue={r?.cutoff}
					/>
				</label>
				<label>
					Opens
					<input
						type="datetime-local"
						name="opens"
						className={field}
						required
						defaultValue={r && local(new Date(r.opens))}
					/>
				</label>
				<label>
					Closes
					<input
						type="datetime-local"
						name="closes"
						className={field}
						required
						defaultValue={r && local(new Date(r.closes))}
					/>
				</label>
				<label>
					Quorum count
					<input
						className={field}
						name="quorum"
						type="number"
						required
						min={1}
						defaultValue={r?.quorum}
					/>
				</label>
				<label>
					Quorum method
					<select
						className={field}
						name="presence"
						required
						defaultValue={r?.presence}
					>
						<option value="">Select</option>
						<option>participation</option>
						<option>checked in</option>
						<option>either</option>
					</select>
				</label>
				{!outside && (
					<label>
						Abstention as participation
						<select
							className={field}
							name="abstain"
							required
							defaultValue={
								r ? (r.abstentionCounts ? "include" : "exclude") : ""
							}
						>
							<option value="">Select</option>
							<option>include</option>
							<option>exclude</option>
						</select>
					</label>
				)}
				{cumulative ? (
					<p className="self-end rounded-lg bg-muted p-3">
						Most votes win. The chair decides a tie.
					</p>
				) : (
					<>
						<Threshold rule={r?.threshold} />
						<label>
							Share of
							<select
								required
								name="denominator"
								className={field}
								defaultValue={r?.denominator}
							>
								<option value="">Select</option>
								{Object.entries(bases).map(([key, name]) => (
									<option key={key} value={key}>
										{name}
									</option>
								))}
							</select>
						</label>
						<label>
							Tied positions
							<select
								required
								name="tie"
								className={field}
								defaultValue={r?.tie}
							>
								<option value="">Select</option>
								<option>runoff</option>
								<option>no decision</option>
								<option value="chair">The chair decides</option>
							</select>
						</label>
					</>
				)}
				<label>
					Proxies (disable for board)
					<select
						required
						name="proxy"
						className={field}
						defaultValue={r?.proxy}
					>
						<option value="">Select</option>
						<option>disabled</option>
						<option>verified</option>
						<option value="substitution">Verified with substitution</option>
					</select>
				</label>
				<label>
					Joint authority
					<select
						required
						name="joint"
						className={field}
						defaultValue={r?.joint}
					>
						<option value="">Select</option>
						<option value="either">Any authorized holder</option>
						<option value="designated">Designate one</option>
					</select>
				</label>
				<label>
					Authorized representatives
					<select
						required
						name="reps"
						className={field}
						defaultValue={r ? (r.representatives ? "allow" : "exclude") : ""}
					>
						<option value="">Select</option>
						<option>allow</option>
						<option>exclude</option>
					</select>
				</label>
				<label>
					Homes with a past-due balance
					<select
						name="standing"
						className={field}
						defaultValue={r?.standing ?? "any"}
						title="Hold them only if an adopted rule makes voting depend on standing"
					>
						<option value="any">Vote like every other home</option>
						<option value="review">
							Held until the registrar decides each one
						</option>
					</select>
				</label>
				<fieldset className="flex flex-wrap gap-3">
					<legend>{outside ? "Ballots go out as" : "Channels"}</legend>
					{channels.map((c) => (
						<label key={c}>
							<input
								type="checkbox"
								name="channel"
								value={c}
								defaultChecked={r?.channels.includes(c)}
							/>{" "}
							{outside ? papers[c] : c}
						</label>
					))}
				</fieldset>
				<label className="sm:col-span-2">
					Adopted rule or poll authority
					<textarea
						name="authority"
						required
						className={field}
						defaultValue={r?.authority}
					/>
				</label>
			</Save>
		</details>
	);
}
