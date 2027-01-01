import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { button, input, secondary } from "#/features/account/security";
import { grantPreset, reviewPreset, savePreset } from "./access.functions";
import { type Register, scopeName, until, usualNote } from "./holdings";
import { administratorRights, levelNames } from "./levels";
import {
	type Action,
	actions,
	allowed,
	type PresetChange,
	type PresetUse,
	preset as rules,
} from "./permissions";
import { byArea, rightName } from "./rights";
import { RightsField } from "./rights-field";
import { readPeriod, StartsAt, StopsAt } from "./times";

type Preset = Register["presets"][number];
type Office = Register["positions"][number];
type Review = NonNullable<Awaited<ReturnType<typeof reviewPreset>>["review"]>;
const label = "min-w-0 text-sm font-medium";
const small =
	"min-h-9 rounded-md border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-60";
const broken = "Could not finish. Refresh and try again.";

type Row = {
	action: string;
	mailboxId: string | null;
	propertyId?: string | null;
	note: string;
};
function Rights({
	title,
	rows,
	data,
	open = true,
	mark,
}: {
	title: string;
	rows: Row[];
	data: Register;
	open?: boolean;
	mark: string;
}) {
	if (!rows.length) return null;
	const usual = usualNote(rows.map((row) => row.note));
	return (
		<details open={open} className="rounded-lg border p-3">
			<summary className="cursor-pointer font-medium">
				{title} · {rows.length}
				{usual && ` · ${usual.text}`}
			</summary>
			<div className="mt-2 grid gap-x-6 gap-y-3 sm:grid-cols-2">
				{byArea(rows, (row) => row.action).map(({ area, rows }) => (
					<section key={area} className="min-w-0">
						<h4 className="border-b pb-1 font-medium">{area}</h4>
						<ul>
							{rows.map((row) => (
								<li
									key={`${row.action} ${row.mailboxId} ${row.propertyId} ${row.note}`}
									className="py-1"
								>
									<span aria-hidden="true" className="tabular-nums">
										{mark}{" "}
									</span>
									{[rightName(row.action), scopeName(data, row)]
										.filter(Boolean)
										.join(" · ")}
									{row.note !== usual?.note && (
										<span className="text-muted-foreground"> · {row.note}</span>
									)}
								</li>
							))}
						</ul>
					</section>
				))}
			</div>
		</details>
	);
}

// Picks a preset for one office, shows what would change and applies it.
export function ApplyPreset({
	data,
	office,
	zone,
	dates,
	done,
	close,
}: {
	data: Register;
	office: Office;
	zone: string;
	dates: Intl.DateTimeFormat;
	done: (message: string) => Promise<void>;
	close: () => void;
}) {
	const fitting = data.presets.filter((p) => p.kind === office.kind);
	const [presetId, setPreset] = useState("");
	const [review, setReview] = useState<{ use: PresetUse; result: Review }>();
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const mail = fitting
		.find((p) => p.id === presetId)
		?.actions.some((action) => action.startsWith("mailbox."));
	async function run(work: () => Promise<string | undefined>) {
		setBusy(true);
		setMessage("");
		try {
			setMessage((await work()) ?? "");
		} catch {
			setMessage(broken);
		} finally {
			setBusy(false);
		}
	}
	const added =
		review?.result.rows.flatMap((row) =>
			row.add.map((span, i) => ({
				...row,
				note:
					row.held || i > 0
						? `from ${dates.format(span.startsAt)}, ${until(span.endsAt, dates)}`
						: until(span.endsAt, dates),
			})),
		) ?? [];
	const others =
		review?.result.others.map((row) => ({
			...row,
			note: until(row.endsAt, dates),
		})) ?? [];
	const replace = review?.use.replace;
	const changes = added.length + (replace ? others.length : 0);
	if (!fitting.length)
		return (
			<p className="mt-3 text-sm">
				There is no preset for{" "}
				{office.kind === "committee" ? "a committee" : "an officer"} yet. Add
				one under Presets.
			</p>
		);
	return (
		<div className="mt-3 space-y-3 rounded-lg border p-3 text-sm">
			<form
				className="grid gap-3 sm:grid-cols-2"
				onChange={() => setReview(undefined)}
				onSubmit={(event) => {
					event.preventDefault();
					const form = new FormData(event.currentTarget);
					const use: PresetUse = {
						presetId,
						officeId: office.id,
						mailboxIds: form.getAll("mailboxIds").map(String),
						replace: form.has("replace"),
						...readPeriod(form, zone),
					};
					void run(async () => {
						const reply = await reviewPreset({ data: use });
						if (!reply.ok || !reply.review) return reply.message ?? broken;
						setReview({ use, result: reply.review });
					});
				}}
			>
				<label className={`${label} sm:col-span-2`}>
					Preset
					<select
						className={input}
						required
						value={presetId}
						onChange={(event) => setPreset(event.target.value)}
					>
						<option value="" disabled>
							Choose a preset
						</option>
						{fitting.map((p) => (
							<option key={p.id} value={p.id}>
								{p.name} · {p.actions.length} rights
							</option>
						))}
					</select>
				</label>
				<StartsAt />
				<StopsAt
					zone={zone}
					what="These rights stop by themselves"
					empty="Leave it empty and the rights last until somebody ends them."
				/>
				{mail && (
					<fieldset className={`${label} sm:col-span-2`}>
						<legend>Mailboxes the office may use</legend>
						{data.boxes
							.filter((b) => !b.retired)
							.map((box) => (
								<label
									key={box.id}
									className="flex min-h-9 items-center gap-2 font-normal"
								>
									<input type="checkbox" name="mailboxIds" value={box.id} />
									<span className="min-w-0 break-words">
										{box.title} · {box.address}
									</span>
								</label>
							))}
						{!data.boxes.some((b) => !b.retired) && (
							<p className="font-normal">
								No mailbox yet. Create one under Shared addresses.
							</p>
						)}
					</fieldset>
				)}
				<label className="flex min-h-9 items-center gap-2 sm:col-span-2">
					<input type="checkbox" name="replace" />
					Also end the rights that are not in the preset
				</label>
				<div className="flex flex-wrap items-center gap-4 sm:col-span-2">
					{!review && (
						<button
							type="submit"
							className={button}
							disabled={busy || !presetId}
						>
							Review changes
						</button>
					)}
					<button type="button" className={secondary} onClick={close}>
						Close
					</button>
				</div>
			</form>
			<output aria-live="polite" className="block empty:hidden">
				{message}
			</output>
			{review && (
				<div className="space-y-3">
					<h4 className="font-semibold">
						{review.result.preset} for {review.result.office}
					</h4>
					{!changes && <p>Nothing to change. The office holds all of it.</p>}
					<Rights title="Adds" mark="+" rows={added} data={data} />
					{replace && (
						<Rights title="Ends" mark="−" rows={others} data={data} />
					)}
					<Rights
						title="Already held"
						mark="="
						open={false}
						rows={review.result.rows
							.filter((row) => row.held)
							.map((row) => ({ ...row, note: until(row.until, dates) }))}
						data={data}
					/>
					{!replace && (
						<Rights
							title="Stays, not in the preset"
							mark="="
							open={false}
							rows={others}
							data={data}
						/>
					)}
					{review.result.unplaced.length > 0 && (
						<p>
							Left out until you choose a mailbox:{" "}
							{review.result.unplaced.map(rightName).join(", ")}.
						</p>
					)}
					{changes > 0 && (
						<button
							type="button"
							className={button}
							disabled={busy}
							onClick={() =>
								void run(async () => {
									const reply = await grantPreset({
										data: { ...review.use, digest: review.result.digest },
									});
									if (!reply.ok || !reply.done) {
										setReview(undefined);
										return reply.message ?? broken;
									}
									await done(
										`${review.result.office}: ${reply.done.added} added, ${reply.done.ended} ended.`,
									);
								})
							}
						>
							Apply to {review.result.office}
						</button>
					)}
				</div>
			)}
		</div>
	);
}

function PresetForm({
	preset,
	save,
	busy,
	cancel,
}: {
	preset?: Omit<Preset, "id" | "revision">;
	save: (value: Extract<PresetChange, { kind: "add" }>["preset"]) => void;
	busy: boolean;
	cancel: () => void;
}) {
	const [kind, setKind] = useState(preset?.kind ?? "officer");
	const [chosen, setChosen] = useState<Action[]>(
		actions.filter((action) => preset?.actions.includes(action)),
	);
	const options = actions.filter((action) => allowed(kind, action));
	return (
		<form
			className="mt-3 grid gap-3 rounded-lg border p-3 sm:grid-cols-2"
			onSubmit={(event) => {
				event.preventDefault();
				const parsed = rules.safeParse({
					name: new FormData(event.currentTarget).get("name"),
					kind,
					actions: chosen,
				});
				if (parsed.success) save(parsed.data);
			}}
		>
			<label className={label}>
				Name
				<input
					className={input}
					name="name"
					required
					maxLength={80}
					defaultValue={preset?.name}
				/>
			</label>
			<label className={label}>
				For
				<select
					className={input}
					value={kind}
					onChange={(event) => {
						const next = event.target.value as typeof kind;
						setKind(next);
						setChosen(chosen.filter((action) => allowed(next, action)));
					}}
				>
					<option value="officer">An officer</option>
					<option value="committee">A committee</option>
				</select>
			</label>
			<RightsField options={options} chosen={chosen} change={setChosen} />
			<div className="flex flex-wrap items-center gap-4 sm:col-span-2">
				<button
					type="submit"
					className={button}
					disabled={busy || !chosen.length}
				>
					Save preset
				</button>
				<button type="button" className={secondary} onClick={cancel}>
					Cancel
				</button>
			</div>
		</form>
	);
}

export function Presets({
	data,
	done,
}: {
	data: Register;
	done: () => Promise<void>;
}) {
	const [open, setOpen] = useState<{ id?: string; copy?: Preset }>();
	const [confirm, setConfirm] = useState("");
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	async function save(change: PresetChange) {
		setBusy(true);
		setMessage("");
		try {
			const reply = await savePreset({ data: change });
			if (!reply.ok) return setMessage(reply.message ?? broken);
			setOpen(undefined);
			setConfirm("");
			await done();
		} catch {
			setMessage(broken);
		} finally {
			setBusy(false);
		}
	}
	const form = (
		preset: Preset | undefined,
		of: Pick<Preset, "id" | "revision"> | undefined,
	): ReactNode => (
		<PresetForm
			preset={preset}
			busy={busy}
			cancel={() => setOpen(undefined)}
			save={(value) =>
				void save(
					of
						? { kind: "edit", id: of.id, revision: of.revision, preset: value }
						: { kind: "add", preset: value },
				)
			}
		/>
	);
	return (
		<details className="rounded-xl border bg-card p-4 text-sm">
			<summary className="cursor-pointer text-base font-semibold">
				Presets ({data.presets.length + 1})
			</summary>
			<p className="mt-2 text-muted-foreground">
				Sets of rights to start from. Change them to fit your association. A
				preset grants nothing until you apply it to an office, and a later
				change leaves the rights of the offices as they are.
			</p>
			<output aria-live="polite" className="block empty:hidden">
				{message}
			</output>
			<ul className="mt-2 divide-y">
				<li className="py-3">
					<p className="min-w-0 break-words">
						<span className="font-medium">{levelNames.administrator}</span> · A
						person · {administratorRights.length} rights
					</p>
					<p className="mt-1 text-muted-foreground">
						Help with accounts, and no right in mail, money or access. It always
						stays as it is. Give it to a person under{" "}
						<Link to="/app/accounts" className="underline">
							Accounts
						</Link>
						: {administratorRights.map(rightName).join(", ").toLowerCase()}.
					</p>
				</li>
				{data.presets.map((preset) => (
					<li key={preset.id} className="py-3">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<p className="min-w-0 break-words">
								<span className="font-medium">{preset.name}</span> ·{" "}
								{preset.kind === "committee" ? "Committee" : "Officer"} ·{" "}
								{preset.actions.length} rights
							</p>
							<div className="flex flex-wrap gap-2">
								<button
									type="button"
									className={small}
									onClick={() => setOpen({ id: preset.id })}
								>
									Edit
								</button>
								<button
									type="button"
									className={small}
									onClick={() =>
										setOpen({
											copy: { ...preset, name: `${preset.name} copy` },
										})
									}
								>
									Copy
								</button>
								<button
									type="button"
									className={small}
									disabled={busy}
									onClick={() =>
										confirm === preset.id
											? void save({
													kind: "remove",
													id: preset.id,
													revision: preset.revision,
												})
											: setConfirm(preset.id)
									}
								>
									{confirm === preset.id ? "Confirm deletion" : "Delete"}
								</button>
							</div>
						</div>
						{open?.id === preset.id && form(preset, preset)}
					</li>
				))}
			</ul>
			{open && !open.id ? (
				<div key={open.copy?.id ?? "new"}>{form(open.copy, undefined)}</div>
			) : (
				<button
					type="button"
					className={`${small} mt-2`}
					onClick={() => setOpen({})}
				>
					New preset
				</button>
			)}
		</details>
	);
}
