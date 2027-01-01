import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { button, input, primary } from "../accounting/style";
import { type Options, options, type Result } from "../migration/history-model";
import { runHistory } from "../migration/migration.functions";
import type { TitleChoice } from "../migration/public-model";
import { type Act, Agreement, Rehearsal } from "../migration/rehearsal";
import { history, kindOf } from "./bulk";
import type { Ownership } from "./homes";
import { displayDay, transferKinds } from "./model";
import { DeedOrder, NameQuestion } from "./settle";
import { card, grid, small, value } from "./view";

type Home = Ownership["changes"][number];
const kinds = {
	individual: "Individual",
	trust: "Trust",
	entity: "Company or other entity",
};
const keeps = "keep";

// Who owns the home now is only in question when the newest deed says so.
const current = ({ pending, proposal }: Home) =>
	pending && proposal ? proposal : { ends: [], starts: [] };
function read(home: Home, d: FormData): TitleChoice | undefined {
	const { last, former, corrections } = home;
	if (!last) return;
	const base = { home: home.id, transfer: last.id };
	if (d.has(keeps)) return { ...base, keep: value(d, "reason") };
	const { ends, starts } = current(home);
	const named = (at: string, deed: string) => {
		const who = value(d, `who-${at}`);
		return {
			as: deed,
			name: value(d, `name-${at}`),
			kind: value(d, `kind-${at}`) as keyof typeof kinds,
			match: who === "new" || who === "separate" ? null : who,
			...(who === "separate" ? { separate: true as const } : {}),
			on: value(d, `start-${at}`),
		};
	};
	return {
		...base,
		ends: ends
			.filter((e) => value(d, `stay-${e.link}`) !== "owner")
			.map((e) => {
				const stay = value(d, `stay-${e.link}`);
				return {
					link: e.link,
					on: value(d, `on-${e.link}`),
					transfer: e.transfer,
					...(stay === "occupant" || stay === "representative" ? { stay } : {}),
				};
			}),
		starts: starts.map((s, i) => ({
			...named(String(i), s.name),
			transfer: s.transfer,
		})),
		past: former.flatMap((f, i) =>
			d.has(`past-${i}`)
				? [
						{
							...named(`past-${i}`, f.name),
							transfer: f.transfer,
							until: value(d, `until-${i}`),
							left: f.left,
						},
					]
				: [],
		),
		corrected: corrections.flatMap((c) =>
			d.has(`fix-${c.link}`)
				? [
						{
							link: c.link,
							on: value(d, `first-${c.link}`),
							transfer: c.transfer,
						},
					]
				: [],
		),
	};
}
// What a choice does, in words.
function outcome(home: Home, choice: Exclude<TitleChoice, { keep: string }>) {
	const names = new Map(home.roster.map((r) => [r.id, r.name]));
	return [
		...choice.ends.map(
			(e) =>
				`${names.get(e.link)} ends ${displayDay(e.on)}${e.stay === "occupant" ? " and stays as resident" : e.stay ? " and represents the new owner" : ""}`,
		),
		...choice.starts.map((s) => `${s.name} starts ${displayDay(s.on)}`),
		...(choice.corrected ?? []).map(
			(c) => `${names.get(c.link)} starts ${displayDay(c.on)}`,
		),
		...(choice.past ?? []).map((p) =>
			p.on === p.until
				? `${p.name} owned it for one day, ${displayDay(p.on)}`
				: `${p.name} owned it ${displayDay(p.on)} to ${displayDay(p.until)}`,
		),
	].join(". ");
}

export function Changes({
	data,
	refresh,
}: {
	data: Ownership;
	refresh: () => Promise<unknown>;
}) {
	const { changes, rights } = data;
	const pending = changes.filter((h) => h.pending);
	// The order of the deeds and the names come first: they decide the rest.
	const open = changes.filter(
		(h) => !h.pending && (h.unclear || h.questions.length > 0),
	);
	const older = changes.filter((h) => !h.pending && !open.includes(h));
	const [chosen, setChosen] = useState<Record<string, TitleChoice>>({});
	const [agreement, setAgreement] = useState("");
	const [notice, setNotice] = useState("");
	const [busy, setBusy] = useState(false);
	const [preview, setPreview] = useState<{
		options: Options;
		result: Result;
	}>();
	const act: Act = async (action) => {
		setBusy(true);
		setNotice("");
		try {
			const { result, error } = await runHistory({ data: action });
			if (error) {
				setNotice(error);
				return null;
			}
			if (action.kind === "apply") {
				setChosen({});
				setNotice("Roster changed. You can undo it under Migration.");
				await refresh();
			}
			return result;
		} catch {
			setNotice(
				"No answer from the server. Try the same step again: changes are applied only once.",
			);
			return null;
		} finally {
			setBusy(false);
		}
	};
	const choose = (id: string, choice?: TitleChoice) => {
		setPreview(undefined);
		const { [id]: _old, ...rest } = chosen;
		setChosen(choice ? { ...rest, [id]: choice } : rest);
	};
	const plain = changes.flatMap((h) => {
		const choice = history(h);
		return choice && !chosen[h.id] ? [choice] : [];
	});
	const left = changes.length - plain.length - Object.keys(chosen).length;
	const picked = changes.filter((h) => chosen[h.id]);
	const review = (home: Home) => (
		<Review
			key={home.id}
			home={home}
			may={rights.apply}
			edit={rights.edit}
			choice={chosen[home.id]}
			choose={(choice) => choose(home.id, choice)}
		/>
	);
	return (
		<fieldset disabled={busy} className="grid min-w-0 gap-4">
			{notice && (
				<p
					role="status"
					className="sticky top-(--below-bar) z-10 rounded-lg border bg-card p-2"
				>
					{notice}
				</p>
			)}
			{!pending.length && !open.length && (
				<p>The roster agrees with every recorded transfer, or was kept.</p>
			)}
			{changes.length > 0 && !rights.apply && (
				<p>
					Changing the roster needs the rights to migrate records, to correct
					properties and to transfer homes.
				</p>
			)}
			{rights.apply && plain.length > 1 && (
				<div className="grid justify-items-start gap-1">
					<button
						type="button"
						className={button}
						onClick={() => {
							setPreview(undefined);
							setChosen({
								...chosen,
								...Object.fromEntries(plain.map((c) => [c.home, c])),
							});
						}}
					>
						Include {plain.length} homes as suggested
						{left > 0 && `, leave ${left}`}
					</button>
					<p className={small}>
						Adds former owners and first days that a deed supports.{" "}
						{left > 0 &&
							`The other ${left === 1 ? "home needs" : `${left} homes need`} your own decision, because the present owners, a name or the order of deeds is open.`}
					</p>
				</div>
			)}
			{open.length > 0 && (
				<h2 className="text-lg font-semibold">
					Order of deeds and names · {open.length}
				</h2>
			)}
			{open.map(review)}
			{pending.length > 0 && (
				<h2 className="text-lg font-semibold">
					Present owners · {pending.length}
				</h2>
			)}
			{pending.map(review)}
			{older.length > 0 && (
				<h2
					className="text-lg font-semibold"
					title="These homes have the right owner. Older deeds name former owners or another first day."
				>
					Former owners and first days · {older.length}
				</h2>
			)}
			{older.map(review)}
			{picked.length > 0 && (
				<form
					className={card}
					onSubmit={async (event) => {
						event.preventDefault();
						const parsed = options.safeParse({
							// The file with the newest deed. Each change names its own.
							sourceId: picked[0].sourceId,
							agreement,
							plan: {
								type: "titles",
								homes: picked.map((h) => chosen[h.id]),
							},
						});
						if (!parsed.success)
							return setNotice("Check the dates, names and reasons above.");
						const result = await act({
							kind: "rehearse",
							options: parsed.data,
						});
						setPreview(result ? { options: parsed.data, result } : undefined);
					}}
				>
					<h2 className="font-semibold">
						{picked.length} {picked.length === 1 ? "home" : "homes"} included
					</h2>
					<div
						onChange={(e) => {
							setPreview(undefined);
							setAgreement((e.target as HTMLInputElement).value.trim());
						}}
					>
						<Agreement />
					</div>
					<button type="submit" className={`${primary} justify-self-start`}>
						Rehearse the changes
					</button>
				</form>
			)}
			{preview && (
				<Rehearsal
					key={preview.result.snapshot}
					{...preview}
					act={act}
					done={() => setPreview(undefined)}
				/>
			)}
		</fieldset>
	);
}

function Review({
	home,
	may,
	edit,
	choice,
	choose,
}: {
	home: Home;
	may: boolean;
	edit: boolean;
	choice?: TitleChoice;
	choose: (choice?: TitleChoice) => void;
}) {
	const [keep, setKeep] = useState(false);
	const { proposal, last, former, corrections } = home;
	if (!last) return null;
	const { ends, starts } = current(home);
	const nothing = !home.pending && !former.length && !corrections.length;
	const deed = (id: string) => {
		const t = home.transfers.find((x) => x.id === id);
		return t ? `${transferKinds[t.kind]}, ${displayDay(t.day)}` : "";
	};
	return (
		<section className={card}>
			<div>
				<h2 className="font-semibold">
					<Link
						to="/app/properties"
						search={{ view: "properties" }}
						state={{ record: home.id }}
						className="underline"
					>
						{home.street}
					</Link>
				</h2>
				<p>
					{!home.unclear &&
						`${transferKinds[last.kind]}, ${displayDay(last.day)}. `}
					{home.pending &&
						(proposal?.household === "continues"
							? "The same household keeps the home."
							: "A new household.")}
				</p>
				{home.elsewhere.map((e) => (
					<p key={e.name} className={small}>
						{e.name} is on the same deed and owns {e.street}, so nothing is
						proposed for that name here.
					</p>
				))}
			</div>
			{home.ties
				.filter((tie) => tie.unclear)
				.map((tie) => (
					<DeedOrder
						key={tie.ids.join()}
						home={home.id}
						tie={tie}
						transfers={home.transfers}
						may={edit}
					/>
				))}
			{home.questions.map((q) => (
				<NameQuestion
					key={`${q.name}-${q.other}`}
					home={home.id}
					{...q}
					may={edit}
				/>
			))}
			{nothing ? null : choice ? (
				<div className="flex flex-wrap items-center gap-3">
					<p>
						{"keep" in choice
							? `The roster stays: ${choice.keep}`
							: outcome(home, choice)}
					</p>
					<button type="button" className={button} onClick={() => choose()}>
						Change
					</button>
				</div>
			) : (
				<form
					className="grid min-w-0 gap-3"
					onSubmit={(event) => {
						event.preventDefault();
						choose(read(home, new FormData(event.currentTarget)));
					}}
				>
					<fieldset disabled={!may} className="grid min-w-0 gap-3">
						{!keep &&
							ends.map((e) => (
								<fieldset key={e.link} className={`${grid} border-l-2 pl-3`}>
									<legend className="font-medium">
										{e.name}{" "}
										<span className={small}>on the roster as owner</span>
									</legend>
									<label>
										What happens
										<select
											name={`stay-${e.link}`}
											className={input}
											required
											defaultValue={
												e.unsure ? "" : e.stays ? "occupant" : "ends"
											}
										>
											{e.unsure && <option value="">Choose</option>}
											<option value="ends">Ownership ends</option>
											<option value="occupant">
												Ownership ends, stays as resident
											</option>
											<option value="representative">
												Ownership ends, represents the new owner
											</option>
											<option value="owner">Still an owner</option>
										</select>
										{e.unsure && (
											<span className={small}>
												The deed does not show that {e.name} gave up every
												interest.
											</span>
										)}
									</label>
									<label title={deed(e.transfer)}>
										Ownership ends on
										<input
											type="date"
											required
											name={`on-${e.link}`}
											defaultValue={e.on ?? last.day}
											className={input}
										/>
										<span className={small}>{deed(e.transfer)}</span>
									</label>
								</fieldset>
							))}
						{!keep &&
							starts.map((s, i) => (
								<fieldset
									key={s.name}
									className={`${grid} border-l-2 border-l-primary pl-3`}
								>
									<legend className="font-medium">
										{s.name} <span className={small}>on the deed as owner</span>
									</legend>
									<Person at={String(i)} name={s.name} like={s.like} />
									<label>
										Owner from
										<input
											type="date"
											required
											name={`start-${i}`}
											defaultValue={s.on}
											className={input}
										/>
										<span className={small}>{deed(s.transfer)}</span>
									</label>
								</fieldset>
							))}
						{!keep &&
							corrections.map((c) => (
								<fieldset key={c.link} className={`${grid} border-l-2 pl-3`}>
									<legend className="font-medium">
										<label>
											<input
												type="checkbox"
												name={`fix-${c.link}`}
												defaultChecked
											/>{" "}
											Correct the first day of {c.name}
										</label>
									</legend>
									<label>
										Owner from
										<input
											type="date"
											name={`first-${c.link}`}
											defaultValue={c.on}
											className={input}
										/>
										<span className={small}>
											{deed(c.transfer)}. The roster says{" "}
											{displayDay(c.was) || "nothing"}.
										</span>
									</label>
								</fieldset>
							))}
						{!keep &&
							former.map((f, i) => (
								<Former key={`${f.name}-${f.on}`} item={f} at={i} deed={deed} />
							))}
						<label>
							<input
								type="checkbox"
								name={keeps}
								checked={keep}
								onChange={(e) => setKeep(e.target.checked)}
							/>{" "}
							Keep the roster as it is
						</label>
						{keep && (
							<label>
								Reason
								<input
									name="reason"
									className={input}
									required
									maxLength={200}
								/>
							</label>
						)}
						{may && (
							<button type="submit" className={`${button} justify-self-start`}>
								Include this home
							</button>
						)}
					</fieldset>
				</form>
			)}
		</section>
	);
}

// Who a name on a deed is, and how the roster writes it.
function Person({
	at,
	name,
	like,
}: {
	at: string;
	name: string;
	like: Home["former"][number]["like"];
}) {
	return (
		<>
			{like.length > 0 ? (
				<label>
					Who this is
					<select name={`who-${at}`} className={input} required defaultValue="">
						<option value="">Choose</option>
						{like.map((p) => (
							<option key={p.id} value={p.id}>
								{p.name}, already on the roster
							</option>
						))}
						<option value="separate">Another person with this name</option>
					</select>
				</label>
			) : (
				<input type="hidden" name={`who-${at}`} value="new" />
			)}
			<label>
				Name on the roster
				<input
					name={`name-${at}`}
					className={input}
					required
					maxLength={200}
					defaultValue={name}
				/>
			</label>
			<label>
				Kind
				<select
					name={`kind-${at}`}
					className={input}
					defaultValue={kindOf(name)}
				>
					{Object.entries(kinds).map(([id, label]) => (
						<option key={id} value={id}>
							{label}
						</option>
					))}
				</select>
			</label>
		</>
	);
}
function Former({
	item: f,
	at,
	deed,
}: {
	item: Home["former"][number];
	at: number;
	deed: (id: string) => string;
}) {
	const [add, setAdd] = useState(true);
	return (
		<fieldset className={`${grid} border-l-2 pl-3`}>
			<legend className="font-medium">
				<label>
					<input
						type="checkbox"
						name={`past-${at}`}
						checked={add}
						onChange={(e) => setAdd(e.target.checked)}
					/>{" "}
					Add {f.name} as a former owner
				</label>
			</legend>
			{add && (
				<>
					<Person at={`past-${at}`} name={f.name} like={f.like} />
					<label>
						Owner from
						<input
							type="date"
							required
							name={`start-past-${at}`}
							defaultValue={f.on}
							className={input}
						/>
						<span className={small}>{deed(f.transfer)}</span>
					</label>
					<label>
						Owner until
						<input
							type="date"
							required
							name={`until-${at}`}
							defaultValue={f.until}
							className={input}
						/>
						<span className={small}>{deed(f.left)}</span>
					</label>
				</>
			)}
		</fieldset>
	);
}
