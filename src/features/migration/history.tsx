import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { button, input, primary } from "../accounting/style";
import {
	categories,
	columns,
	type HistoryAction,
	type Options,
	options,
} from "./history-model";
import {
	loadArchive,
	type migrationData,
	runHistory,
} from "./migration.functions";

const card =
	"grid min-w-0 gap-3 rounded-xl border bg-card p-4 [overflow-wrap:anywhere]";
const grid = "grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3";
type Data = Awaited<ReturnType<typeof migrationData>>;
const get = (d: FormData, k: string) => String(d.get(k) ?? "").trim();
export function History({
	data,
	source,
	viewer,
	refresh,
}: {
	data: Data;
	source?: string;
	viewer: string;
	refresh: () => void;
}) {
	const [query, search] = useState("");
	const { data: archive, refetch } = useQuery({
		queryKey: ["archive", viewer, query],
		queryFn: () => loadArchive({ data: query }),
		retry: false,
		gcTime: 0,
	});
	const [sheet, setSheet] = useState(0),
		[header, setHeader] = useState(0);
	const [kind, choose] = useState("");
	const [notice, setNotice] = useState("");
	const [busy, setBusy] = useState(false);
	const [preview, review] = useState<{
		options: Options;
		value: NonNullable<Awaited<ReturnType<typeof runHistory>>["result"]>;
	}>();
	async function submit(action: HistoryAction) {
		setBusy(true);
		try {
			const { result, error } = await runHistory({ data: action });
			setNotice(
				error ??
					(result?.id
						? "Applied. The saved receipt covers future retries."
						: result
							? "Check controls against the source."
							: "Request resolved."),
			);
			review(
				result && !result.id && action.kind === "preview"
					? { options: action.options, value: result }
					: undefined,
			);
			if (!error && action.kind !== "preview") {
				await refetch();
				refresh();
			}
		} catch {
			setNotice("Check access, then retry the same batch.");
		} finally {
			setBusy(false);
		}
	}
	const first = archive?.runs[0]?.options;
	const headers = data.sheets[sheet]?.sample[header] ?? [];
	if (!archive) return <p>Archive unavailable.</p>;
	return (
		<fieldset className={card} disabled={busy}>
			<h2 className="font-semibold text-lg">Import and archive</h2>
			{first && (
				<p>
					Fixed cutover · {first.cutover} ·{" "}
					{first.strategy === "opening" ? "Opening balances" : "Full history"}
				</p>
			)}
			{!!source && data.sheets.length > 0 && (
				<details>
					<summary className="cursor-pointer font-semibold">
						Apply a confirmed roster or map history
					</summary>
					<form
						className="grid gap-3 mt-3"
						onChange={() => review(undefined)}
						onSubmit={(e) => {
							e.preventDefault();
							const d = new FormData(e.currentTarget);
							const plan =
								kind === "records"
									? {
											type: kind,
											sheet,
											header,
											mapping: Object.fromEntries(
												columns.flatMap((k) =>
													get(d, k) ? [[k, Number(get(d, k))]] : [],
												),
											),
										}
									: {
											type: kind,
											kind: get(d, "legal"),
											previewId: get(d, "preview"),
											effective: get(d, "effective") || undefined,
										};
							const parsed = options.safeParse({
								plan,
								sourceId: source,
								strategy: first?.strategy ?? get(d, "strategy"),
								cutover: first?.cutover ?? get(d, "cutover"),
								agreement: get(d, "agreement"),
							});
							if (!parsed.success)
								return setNotice("Check settings and column choices.");
							void submit({ kind: "preview", options: parsed.data });
						}}
					>
						<p>
							The first application fixes the cutover and strategy. Combine all
							postings into one worksheet. Apply owners first. Roster amounts
							are controls only.
						</p>
						<div className={grid}>
							{!first && (
								<>
									<label>
										Strategy
										<select
											name="strategy"
											required
											className={input}
											defaultValue=""
										>
											<option value="">Choose</option>
											<option value="opening">Agreed opening balances</option>
											<option value="full">Full history</option>
										</select>
									</label>
									<label>
										Cutover
										<input
											type="date"
											name="cutover"
											required
											className={input}
										/>
									</label>
								</>
							)}
							<label>
								Agreement or record reference
								<input
									className={input}
									required
									name="agreement"
									maxLength={200}
								/>
							</label>
							<label>
								Source use
								<select
									required
									value={kind}
									onChange={(e) => choose(e.target.value)}
									className={input}
								>
									<option value="">Choose</option>
									<option value="roster">Confirmed owners</option>
									<option value="records">Historical worksheet</option>
								</select>
							</label>
							{kind === "roster" && (
								<>
									<label>
										Confirmed mapping
										<select
											className={input}
											defaultValue=""
											name="preview"
											required
										>
											<option value="">Choose</option>
											{data.plans
												.filter((p) => p.confirmedAt)
												.map((p) => (
													<option value={p.id} key={p.id}>
														Sheet {p.layout.sheet + 1} · {p.controls?.records}{" "}
														records · {p.id.slice(0, 8)}
													</option>
												))}
										</select>
									</label>
									<label>
										New parties in this batch
										<select
											required
											name="legal"
											className={input}
											defaultValue=""
										>
											<option value="">Choose one kind</option>
											<option value="individual">Individuals</option>
											<option value="trust">Trusts</option>
											<option value="entity">Entities</option>
										</select>
									</label>
									<label>
										Start if absent from source
										<input className={input} type="date" name="effective" />
									</label>
								</>
							)}
							{kind === "records" && (
								<>
									<label>
										Worksheet
										<select
											className={input}
											value={sheet}
											onChange={(e) => {
												setSheet(Number(e.target.value));
												setHeader(0);
											}}
										>
											{data.sheets.map((s, i) => (
												<option key={s.name} value={i}>
													{s.name}
												</option>
											))}
										</select>
									</label>
									<label>
										Header row
										<input
											type="number"
											className={input}
											min={1}
											max={data.sheets[sheet]?.sample.length}
											value={header + 1}
											onChange={(e) => setHeader(Number(e.target.value) - 1)}
										/>
									</label>
									<div className="col-span-full grid gap-2">
										<p>Categories · {categories.join(", ")}</p>
										<p>
											Use unique IDs per category, YYYY-MM-DD dates, whole USD
											cents and exact fund, debit and credit codes. Invoice and
											credit rows need lot and person IDs. Invoices need a due
											date. Opening offsets use equity. Payments post only in
											full history. Attach staged reference files by SHA-256.
											Record omissions as gaps.
										</p>
									</div>
									{columns.map((k) => {
										const index = headers.findIndex(
											(h) => h.toLowerCase().trim() === k,
										);
										return (
											<label key={`${sheet}-${header}-${k}`}>
												{k}
												<select
													name={k}
													required={[
														"category",
														"id",
														"label",
														"date",
													].includes(k)}
													className={input}
													defaultValue={index === -1 ? "" : index}
												>
													<option value="">Unmapped</option>
													{headers
														.map((h, index) => ({ h, i: index }))
														.map(({ h, i }) => (
															<option value={i} key={`${h}-${i}`}>
																{i + 1} · {h}
															</option>
														))}
												</select>
											</label>
										);
									})}
								</>
							)}
						</div>
						<button type="submit" className={button}>
							Review batch
						</button>
					</form>
				</details>
			)}
			{notice && <p role="status">{notice}</p>}
			{preview && (
				<div className={card}>
					<h3 className="font-semibold">Control totals</h3>
					<Controls value={preview.value.totals} />
					{preview.value.blockers.length ? (
						<ul>
							{preview.value.blockers.slice(0, 50).map((issue) => (
								<li key={issue}>{issue}</li>
							))}
						</ul>
					) : (
						<form
							className={grid}
							onSubmit={(e) => {
								e.preventDefault();
								const d = new FormData(e.currentTarget);
								void submit({
									kind: "apply",
									options: preview.options,
									confirmation: {
										snapshot: preview.value.snapshot,
										rows: Number(get(d, "rows")),
										debits: get(d, "debits"),
										attachments: Number(get(d, "attachments")),
									},
								});
							}}
						>
							{["rows", "debits", "attachments"].map((k) => (
								<label key={k}>
									Confirm {k}
									{k === "debits" ? " in cents" : ""}
									<input
										className={input}
										inputMode="numeric"
										pattern="[0-9]+"
										required
										name={k}
									/>
								</label>
							))}
							<button type="submit" className={primary}>
								Apply once
							</button>
						</form>
					)}
				</div>
			)}
			<details>
				<summary className="cursor-pointer">
					Import receipts · {archive.runs.length}
				</summary>
				{archive.runs.map((r) => (
					<article className={card} key={r.id}>
						<a
							className="underline"
							href={`/api/migration-source?id=${r.sourceId}`}
						>
							{r.options.agreement} · {r.segment}
						</a>
						<Controls value={r.totals} />
						<p>SHA-256 · {r.snapshot}</p>
					</article>
				))}
			</details>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					search(get(new FormData(e.currentTarget), "query"));
				}}
				className="flex flex-wrap items-end gap-2"
			>
				<label className="grow">
					Search archive by source ID, lot, person, category or text
					<input className={input} name="query" maxLength={120} />
				</label>
				<button className={button} type="submit">
					Search archive
				</button>
			</form>
			<p>Up to 100 matches · {archive.rows.length} shown</p>
			{archive.rows.map((r) => (
				<details key={r.id}>
					<summary className="cursor-pointer">
						{r.day} · {r.category} · {r.external} · {r.label}{" "}
						{r.category === "request" &&
							(r.resolvedAt ? "· Resolved" : "· Open")}
					</summary>
					<p className="whitespace-pre-wrap">{r.details}</p>
					<p>
						{r.lot} {r.person} {r.cents && `${r.cents} cents`} · Row {r.row}
					</p>
					{r.attachmentId && (
						<a
							className="underline"
							href={`/api/migration-source?id=${r.attachmentId}`}
						>
							Download evidence
						</a>
					)}
					{r.category === "request" &&
						(r.resolution ? (
							<p>{r.resolution}</p>
						) : (
							<form
								onSubmit={(e) => {
									e.preventDefault();
									void submit({
										kind: "resolve",
										id: r.id,
										reason: get(new FormData(e.currentTarget), "reason"),
									});
								}}
							>
								<label>
									Resolution
									<input
										name="reason"
										maxLength={200}
										required
										className={input}
									/>
								</label>
								<button className={button} type="submit">
									Resolve request
								</button>
							</form>
						))}
				</details>
			))}
		</fieldset>
	);
}
function Controls({ value: t }: { value: import("./history-model").Totals }) {
	return (
		<p>
			{t.rows} rows · {t.skipped} skipped · {t.lots} lots · {t.people} parties ·{" "}
			{t.attachments} attachments · {t.debits} cents each side · {t.invoices}{" "}
			invoiced · {t.credits} credit ·{" "}
			{Object.entries(t.counts)
				.map(([k, v]) => `${k} × ${v}`)
				.join(" · ")}
		</p>
	);
}
