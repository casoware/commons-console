import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { button, input, primary } from "../accounting/style";
import { type Options, options, type Result } from "../migration/history-model";
import { runHistory } from "../migration/migration.functions";
import type { TitleChoice } from "../migration/public-model";
import { type Act, Agreement, Rehearsal } from "../migration/rehearsal";
import type { Ownership } from "./homes";
import { displayDay, transferKinds } from "./model";
import { isOrganization, isTrust } from "./names";
import { card, grid, small, value } from "./view";

type Home = Ownership["pending"][number];
const kinds = {
	individual: "Individual",
	trust: "Trust",
	entity: "Company or other entity",
};
const kindOf = (name: string): keyof typeof kinds =>
	isTrust(name) ? "trust" : isOrganization(name) ? "entity" : "individual";
const keeps = "keep";

// The choice the deeds suggest. Undefined when a person has to answer first.
function suggested(home: Home): TitleChoice | undefined {
	const { proposal, last } = home;
	if (!proposal || !last) return;
	if (
		proposal.starts.some((s) => s.like.length) ||
		proposal.ends.some((e) => !e.on)
	)
		return;
	return {
		home: home.id,
		transfer: last.id,
		ends: proposal.ends.map((e) => ({
			link: e.link,
			on: e.on ?? "",
			transfer: e.transfer,
			...(e.stays ? { stay: "occupant" as const } : {}),
		})),
		starts: proposal.starts.map((s) => ({
			name: s.name,
			kind: kindOf(s.name),
			match: null,
			on: s.on,
			transfer: s.transfer,
		})),
	};
}
function read(home: Home, d: FormData): TitleChoice | undefined {
	const { proposal, last } = home;
	if (!proposal || !last) return;
	const base = { home: home.id, transfer: last.id };
	if (d.has(keeps)) return { ...base, keep: value(d, "reason") };
	return {
		...base,
		ends: proposal.ends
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
		starts: proposal.starts.map((s, i) => {
			const who = value(d, `who-${i}`);
			return {
				name: value(d, `name-${i}`),
				kind: value(d, `kind-${i}`) as keyof typeof kinds,
				match: who === "new" || who === "separate" ? null : who,
				...(who === "separate" ? { separate: true as const } : {}),
				on: value(d, `start-${i}`),
				transfer: s.transfer,
			};
		}),
	};
}

export function Changes({
	data,
	refresh,
}: {
	data: Ownership;
	refresh: () => Promise<unknown>;
}) {
	const { pending, rights } = data;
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
	const plain = pending.flatMap((h) => {
		const choice = suggested(h);
		return choice && !chosen[h.id] ? [choice] : [];
	});
	const picked = pending.filter((h) => chosen[h.id]);
	return (
		<fieldset disabled={busy} className="grid min-w-0 gap-4">
			{notice && (
				<p
					role="status"
					className="sticky top-1 z-10 rounded-lg border bg-card p-2"
				>
					{notice}
				</p>
			)}
			{!pending.length && (
				<p>The roster agrees with every recorded transfer, or was kept.</p>
			)}
			{pending.length > 0 && !rights.apply && (
				<p>
					Changing the roster needs the rights to migrate records, to correct
					properties and to transfer homes.
				</p>
			)}
			{rights.apply && plain.length > 1 && (
				<button
					type="button"
					className={`${button} justify-self-start`}
					onClick={() => {
						setPreview(undefined);
						setChosen({
							...chosen,
							...Object.fromEntries(plain.map((c) => [c.home, c])),
						});
					}}
				>
					Include {plain.length} homes as suggested
				</button>
			)}
			{pending.map((home) => (
				<Review
					key={home.id}
					home={home}
					may={rights.apply}
					choice={chosen[home.id]}
					choose={(choice) => choose(home.id, choice)}
				/>
			))}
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
	choice,
	choose,
}: {
	home: Home;
	may: boolean;
	choice?: TitleChoice;
	choose: (choice?: TitleChoice) => void;
}) {
	const [keep, setKeep] = useState(false);
	const { proposal, last } = home;
	if (!proposal || !last) return null;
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
						search={{ property: home.id }}
						className="underline"
					>
						{home.street}
					</Link>
				</h2>
				<p>
					{transferKinds[last.kind]}, {displayDay(last.day)}.{" "}
					{proposal.household === "continues"
						? "The same household keeps the home."
						: "A new household."}
				</p>
			</div>
			{choice ? (
				<div className="flex flex-wrap items-center gap-3">
					<p>
						{"keep" in choice
							? `The roster stays: ${choice.keep}`
							: [
									...choice.ends.map((e) => {
										const name = proposal.ends.find(
											(p) => p.link === e.link,
										)?.name;
										return `${name} ends ${displayDay(e.on)}${e.stay === "occupant" ? " and stays as resident" : e.stay ? " and represents the new owner" : ""}`;
									}),
									...choice.starts.map(
										(s) => `${s.name} starts ${displayDay(s.on)}`,
									),
								].join(". ")}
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
							proposal.ends.map((e) => (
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
											defaultValue={e.stays ? "occupant" : ""}
										>
											<option value="">Ownership ends</option>
											<option value="occupant">
												Ownership ends, stays as resident
											</option>
											<option value="representative">
												Ownership ends, represents the new owner
											</option>
											<option value="owner">Still an owner</option>
										</select>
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
							proposal.starts.map((s, i) => (
								<fieldset
									key={s.name}
									className={`${grid} border-l-2 border-l-primary pl-3`}
								>
									<legend className="font-medium">
										{s.name} <span className={small}>on the deed as owner</span>
									</legend>
									{s.like.length > 0 ? (
										<label>
											Who this is
											<select
												name={`who-${i}`}
												className={input}
												required
												defaultValue=""
											>
												<option value="">Choose</option>
												{s.like.map((p) => (
													<option key={p.id} value={p.id}>
														{p.name}, already on the roster
													</option>
												))}
												<option value="separate">
													Another person with this name
												</option>
											</select>
										</label>
									) : (
										<input type="hidden" name={`who-${i}`} value="new" />
									)}
									<label>
										Name on the roster
										<input
											name={`name-${i}`}
											className={input}
											required
											maxLength={200}
											defaultValue={s.name}
										/>
									</label>
									<label>
										Kind
										<select
											name={`kind-${i}`}
											className={input}
											defaultValue={kindOf(s.name)}
										>
											{Object.entries(kinds).map(([id, label]) => (
												<option key={id} value={id}>
													{label}
												</option>
											))}
										</select>
									</label>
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
