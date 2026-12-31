import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { formatAmount } from "#/features/accounting/journal";
import { button, input, primary } from "#/features/accounting/style";
import { History } from "#/features/migration/history";
import {
	type Edit,
	edit,
	type Field,
	labels,
	type Mapping,
} from "#/features/migration/input";
import {
	editPreview,
	migrationData,
} from "#/features/migration/migration.functions";

export const Route = createFileRoute("/app/migration")({
	component: Migration,
	gcTime: 0,
	preload: false,
});
type Data = Awaited<ReturnType<typeof migrationData>>;
type Save = (value: Edit) => Promise<void>;
const field = (data: FormData, key: string) =>
	String(data.get(key) ?? "").trim();
const card =
	"grid min-w-0 gap-3 rounded-xl border bg-card p-4 [overflow-wrap:anywhere]";
const split = "grid min-w-0 gap-3 sm:grid-cols-2";
const row = "flex min-w-0 flex-wrap items-center gap-3";
const small = "text-xs text-muted-foreground";
function Migration() {
	const { user, access } = Route.useRouteContext();
	const [source, setSource] = useState<string>();
	const [preview, setPreview] = useState<string>();
	const [notice, setNotice] = useState("");
	const [busy, setBusy] = useState(false);
	const query = useQuery({
		queryKey: ["migration", user.id, access.officeId, source, preview],
		queryFn: () => migrationData({ data: { source, preview } }),
		gcTime: 0,
		retry: false,
	});
	const { data } = query;
	const open = (id?: string) => {
		setSource(id);
		setPreview(undefined);
		setNotice("");
	};
	async function upload(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const d = new FormData(event.currentTarget);
		const file = d.get("source");
		if (!file || typeof file === "string") return;
		setBusy(true);
		try {
			const result = await fetch("/api/migration-source", {
				method: "POST",
				body: file,
				headers: {
					"X-File-Name": encodeURIComponent(file.name),
					"X-Label": encodeURIComponent(field(d, "label")),
					"X-Kind": field(d, "kind"),
				},
			});
			if (!result.ok) throw new Error();
			const { id } = await result.json();
			open(id);
			await query.refetch();
		} catch {
			setNotice(
				"Could not stage this source. Check your access, format and size.",
			);
		} finally {
			setBusy(false);
		}
	}
	const save: Save = async (value) => {
		setBusy(true);
		try {
			const parsed = edit.safeParse(value);
			if (!parsed.success) {
				setNotice("Check column selections and required fields.");
				return;
			}
			const result = await editPreview({ data: parsed.data });
			if (result.id) setPreview(result.id);
			setNotice(result.error ?? "Preview saved.");
			await query.refetch();
		} catch {
			setNotice("Could not save the preview. Refresh before retrying.");
		} finally {
			setBusy(false);
		}
	};
	if (query.isError) return <p role="alert">Migration unavailable.</p>;
	if (!data) return <p>Loading sources…</p>;
	const current = data.list.find((x) => x.id === source);
	const plan = data.plans.find((p) => p.id === preview);
	return (
		<section className="grid min-w-0 gap-4 text-sm">
			<h1 className="text-2xl font-semibold">Migration</h1>
			<p>
				Check source records before import. Confirming a preview preserves your
				decisions. It creates no roster entries, logins, charges or notices.
			</p>
			{notice && (
				<p role="status" className="sticky top-1 rounded-lg border bg-card p-2">
					{notice}
				</p>
			)}
			<fieldset className="grid min-w-0 gap-4" disabled={busy}>
				<details className={card}>
					<summary className="cursor-pointer font-semibold">
						Stage a private original
					</summary>
					<form className="mt-3 grid min-w-0 gap-3" onSubmit={upload}>
						<label>
							Source reference
							<input className={input} name="label" maxLength={200} required />
						</label>
						<label>
							Format
							<select name="kind" className={input} defaultValue="" required>
								<option value="" disabled>
									Choose
								</option>
								<option value="csv">CSV</option>
								<option value="xlsx">XLSX</option>
								<option value="reference">Supporting PDF or file</option>
							</select>
						</label>
						<label>
							Original file
							<input className={input} required name="source" type="file" />
						</label>
						<p className={small}>
							Tables up to 4 MiB, 5,000 rows and 64 columns. Supporting files up
							to 16 MiB. Identical uploads reopen the original.
						</p>
						<button className={primary} type="submit">
							Stage file
						</button>
					</form>
				</details>
				<label>
					Private sources
					<select
						className={input}
						value={source ?? ""}
						onChange={(e) => open(e.target.value || undefined)}
					>
						<option value="">Choose a source</option>
						{data.list.map((s) => (
							<option value={s.id} key={s.id}>
								{s.label} · {s.name}
							</option>
						))}
					</select>
				</label>
				<History
					key={source ?? "none"}
					data={data}
					source={source}
					viewer={JSON.stringify([user.id, access.officeId])}
					refresh={() => void query.refetch()}
				/>
				{current && (
					<article className={card}>
						<h2 className="text-lg font-semibold">{current.label}</h2>
						<a
							className="text-primary underline"
							href={`/api/migration-source?id=${current.id}`}
							download
						>
							Download original · {current.name} ·{" "}
							{current.bytes.toLocaleString()} bytes
						</a>
						<p className={small}>SHA-256 {current.digest}</p>
						<button
							type="button"
							className={button}
							onClick={() => navigator.clipboard.writeText(current.id)}
						>
							Copy source ID
						</button>
						{data.sheets.length > 0 && (
							<MappingForm
								key={current.id}
								id={current.id}
								sheets={data.sheets}
								save={save}
							/>
						)}
					</article>
				)}
				{data.plans.length > 0 && (
					<label>
						Saved mappings
						<select
							className={input}
							value={preview ?? ""}
							onChange={(e) => setPreview(e.target.value || undefined)}
						>
							<option value="">Choose mapping</option>
							{data.plans.map((p) => (
								<option key={p.id} value={p.id}>
									{p.id.slice(0, 8)} · {data.sheets[p.layout.sheet]?.name} ·
									Rows {p.layout.header + 2}–{p.layout.end}{" "}
									{p.confirmedAt ? "· Confirmed" : ""}
								</option>
							))}
						</select>
					</label>
				)}
				{plan && data.review && (
					<Review key={plan.id} plan={plan} review={data.review} save={save} />
				)}
			</fieldset>
		</section>
	);
}

function MappingForm({
	id,
	sheets,
	save,
}: {
	id: string;
	sheets: Data["sheets"];
	save: Save;
}) {
	const [index, setIndex] = useState(0);
	const current = sheets[index];
	const [header, setHeader] = useState(current.header);
	return (
		<details>
			<summary className="cursor-pointer font-semibold">
				Map roster columns
			</summary>
			<form
				className="mt-3 grid min-w-0 gap-3"
				onSubmit={(event) => {
					event.preventDefault();
					const d = new FormData(event.currentTarget);
					const mapping = Object.fromEntries(
						Object.keys(labels)
							.filter((k) => field(d, k))
							.map((k) => [k, Number(field(d, k))]),
					) as Mapping;
					void save({
						kind: "map",
						id,
						layout: {
							mapping,
							sheet: index,
							header,
							end: Number(field(d, "end")),
						},
					});
				}}
			>
				<label>
					Sheet
					<select
						className={input}
						value={index}
						onChange={(e) => {
							const i = Number(e.target.value);
							setIndex(i);
							setHeader(sheets[i].header);
						}}
					>
						{sheets.map((sheet, i) => (
							<option value={i} key={sheet.name}>
								{sheet.name}
							</option>
						))}
					</select>
				</label>
				<div key={index} className={split}>
					<label>
						Header row
						<select
							className={input}
							value={header}
							onChange={(e) => setHeader(Number(e.target.value))}
						>
							{Array.from(current.sample.entries()).map(([i, cells]) => (
								<option key={i + cells.join("/")} value={i}>
									{i + 1} · {cells.join(" / ").slice(0, 100)}
								</option>
							))}
						</select>
					</label>
					<label>
						Last data row
						<input
							className={input}
							type="number"
							min={header + 2}
							max={current.length}
							name="end"
							defaultValue={current.length}
							required
						/>
					</label>
				</div>
				<div className={split} key={`${index}-${header}`}>
					{Object.entries(labels).map(([k, label]) => {
						const required = ["lot", "street", "name"].includes(k);
						return (
							<label key={k}>
								{label}
								{required ? " *" : ""}
								<select
									name={k}
									className={input}
									required={required}
									defaultValue={
										header === current.header
											? (current.mapping[k as Field] ?? "")
											: ""
									}
								>
									<option value="">Unmapped</option>
									{Array.from((current.sample[header] ?? []).entries()).map(
										([i, cell]) => (
											<option key={i + cell} value={i}>
												{i + 1} · {cell || "(blank)"}
											</option>
										),
									)}
								</select>
							</label>
						);
					})}
				</div>
				<button type="submit" className={primary}>
					Preview mapping
				</button>
			</form>
		</details>
	);
}

function Review({
	plan,
	review,
	save,
}: {
	plan: Data["plans"][number];
	review: NonNullable<Data["review"]>;
	save: Save;
}) {
	const [only, setOnly] = useState(false);
	const [page, setPage] = useState(0);
	const filtered = review.rows.filter((r) => !only || r.issues.length);
	const { controls } = review;
	const version = { id: plan.id, revision: plan.revision };
	return (
		<section className="grid min-w-0 gap-3">
			<h2 className="text-lg font-semibold">Roster preview</h2>
			<p className="tabular-nums">
				{controls.records} records · {controls.lots} lots · {controls.people}{" "}
				people · {controls.skipped} skipped · {review.unresolved} unresolved
				{controls.amount !== null
					? ` · ${formatAmount(BigInt(controls.amount))}`
					: ""}
			</p>
			<p className={small}>
				{Object.entries(plan.layout.mapping)
					.map(([k, v]) => `${labels[k as Field]} → ${v + 1}`)
					.join(" · ")}
			</p>
			<label>
				<input
					type="checkbox"
					checked={only}
					onChange={(e) => {
						setPage(0);
						setOnly(e.target.checked);
					}}
				/>{" "}
				Show unresolved rows only
			</label>
			{filtered.slice(page * 20, page * 20 + 20).map((r) => (
				<article key={`${r.number}-${plan.revision}`} className={card}>
					<div className={row}>
						<h3 className="font-semibold">
							Row {r.number} · {r.source}
						</h3>
						{r.decision?.kind === "skip"
							? "Skipped"
							: r.coOwner
								? "Co-owner"
								: r.propertyId
									? "Existing lot"
									: "New lot"}
					</div>
					<p>
						{r.lot} · {r.street} · {r.name}
					</p>
					<p>
						{[
							r.person,
							r.email,
							r.phone,
							r.mailing,
							r.startsOn ?? r.starts,
							r.amount,
						]
							.filter(Boolean)
							.join(" · ")}
					</p>
					{r.decision && (
						<p className={small}>
							{r.decision.reason} · Original {r.original.lot} ·{" "}
							{r.original.street} · {r.original.name}
						</p>
					)}
					{r.issues.length > 0 && (
						<p className="font-medium text-destructive">
							{r.issues.join(" · ")}
						</p>
					)}
					{!plan.confirmedAt && (
						<details>
							<summary className="cursor-pointer">Resolve row</summary>
							<form
								className="mt-3 grid gap-3"
								onSubmit={(e) => {
									e.preventDefault();
									const d = new FormData(e.currentTarget);
									const reason = field(d, "reason");
									void save({
										kind: "decide",
										...version,
										row: r.number,
										decision:
											field(d, "action") === "skip"
												? { kind: "skip", reason }
												: {
														kind: "include",
														reason,
														lot: field(d, "lot"),
														street: field(d, "street"),
														name: field(d, "name"),
														person: field(d, "person"),
														match: field(d, "match") || null,
													},
									});
								}}
							>
								<label>
									Decision
									<select
										name="action"
										className={input}
										defaultValue=""
										required
									>
										<option disabled value="">
											Choose
										</option>
										<option value="include">Include after review</option>
										<option value="skip">Skip duplicate or invalid row</option>
									</select>
								</label>
								<div className={split}>
									<label>
										Lot
										<input className={input} name="lot" defaultValue={r.lot} />
									</label>
									<label>
										Street
										<input
											className={input}
											name="street"
											defaultValue={r.street}
										/>
									</label>
									<label>
										Person name
										<input
											className={input}
											name="name"
											defaultValue={r.name}
										/>
									</label>
									<label>
										Person ID in source
										<input
											className={input}
											name="person"
											defaultValue={r.person}
										/>
									</label>
								</div>
								<label>
									Identity
									<select
										className={input}
										name="match"
										defaultValue={r.match ?? ""}
									>
										<option value="">Use source person ID</option>
										{review.contacts.map((c) => (
											<option value={c.id} key={c.id}>
												{c.name} · {c.email ?? c.id.slice(0, 8)}
											</option>
										))}
									</select>
								</label>
								<label>
									Reason
									<input
										className={input}
										required
										name="reason"
										maxLength={200}
									/>
								</label>
								<button className={button} type="submit">
									Record decision
								</button>
							</form>
						</details>
					)}
				</article>
			))}
			<div className={row}>
				<button
					type="button"
					className={button}
					disabled={!page}
					onClick={() => setPage(page - 1)}
				>
					Previous
				</button>
				<button
					type="button"
					className={button}
					disabled={(page + 1) * 20 >= filtered.length}
					onClick={() => setPage(page + 1)}
				>
					Next
				</button>
			</div>
			{plan.confirmedAt ? (
				<p>
					{review.changed
						? "Roster changed since confirmation. Reconcile again before import."
						: "Preview confirmed."}
				</p>
			) : (
				<form
					className={card}
					onSubmit={(event) => {
						event.preventDefault();
						const d = new FormData(event.currentTarget);
						void save({
							kind: "confirm",
							...version,
							snapshot: review.snapshot,
							controls: {
								records: Number(field(d, "records")),
								people: Number(field(d, "people")),
								lots: Number(field(d, "lots")),
								skipped: Number(field(d, "skipped")),
								amount: controls.amount === null ? null : field(d, "amount"),
							},
						});
					}}
				>
					<h3 className="font-semibold">Reconcile against source totals</h3>
					<div className={split}>
						{["records", "lots", "people", "skipped"].map((k) => (
							<label key={k}>
								Expected {k}
								<input
									name={k}
									required
									type="number"
									min="0"
									className={input}
								/>
							</label>
						))}
						{controls.amount !== null && (
							<label>
								Expected total in cents
								<input name="amount" required className={input} />
							</label>
						)}
					</div>
					<button
						disabled={review.unresolved > 0}
						type="submit"
						className={primary}
					>
						Confirm preview
					</button>
				</form>
			)}
		</section>
	);
}
