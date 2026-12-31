import { type FormEvent, useState } from "react";
import { FeedControls } from "./feed-view";
import type { Finance } from "./finance";
import type { FinanceProps } from "./finance-view";
import { formatAmount } from "./journal";
import { mappingSchema, maxBytes, type StatementPreview } from "./statements";
import { button, input, list, primary } from "./style";

type Props = FinanceProps & { bank: Finance["banks"][number] };

export function Statements(props: Props) {
	const { data, bank, save } = props;
	const imports = data.imports.filter((row) => row.bankId === bank.id);
	const rows = data.transactions.filter(
		(row) =>
			row.bankId === bank.id &&
			row.resolution !== "duplicate" &&
			row.resolution !== "advance",
	);
	return (
		<>
			{data.access.correct && <FeedControls {...props} />}
			{data.access.correct && <Uploader {...props} />}
			<h2 className="font-semibold">Source history</h2>
			{imports.length === 0 ? (
				<p>No statements yet.</p>
			) : (
				<ul className={list}>
					{imports.map((receipt) => {
						const source = data.observations.filter(
							(row) => row.importId === receipt.id,
						);
						return (
							<li className="p-3" key={receipt.id}>
								<div className="flex flex-wrap justify-between gap-2">
									<strong>
										{receipt.createdAt.toISOString().slice(0, 10)} ·{" "}
										{receipt.format.toUpperCase()}
									</strong>
									<span className="tabular-nums">
										{receipt.rowCount} rows · {formatAmount(receipt.totalCents)}
									</span>
								</div>
								<p>
									{["new", "existing", "advanced", "review"]
										.map(
											(outcome) =>
												`${source.filter((row) => row.outcome === outcome).length} ${outcome}`,
										)
										.join(" · ")}
								</p>
								{receipt.mapping && (
									<details>
										<summary className="cursor-pointer underline">
											Applied columns
										</summary>
										<dl>
											{Object.entries(receipt.mapping).map(([key, value]) => (
												<div className="flex flex-wrap gap-2" key={key}>
													<dt>{key}</dt>
													<dd>{value}</dd>
												</div>
											))}
										</dl>
									</details>
								)}
								{data.access.export && receipt.format !== "feed" && (
									<a
										href={`/api/statements?id=${receipt.id}`}
										className="underline"
									>
										Download original
									</a>
								)}
							</li>
						);
					})}
				</ul>
			)}
			<h2 className="font-semibold">Bank activity for review</h2>
			<p>Imports do not post to the journal or clear register lines.</p>
			<ul className={list}>
				{rows.map((row) => {
					const original =
						row.candidateId && !row.resolution
							? rows.find((t) => t.id === row.candidateId)
							: undefined;
					return (
						<li className="space-y-2 p-3 [overflow-wrap:anywhere]" key={row.id}>
							<div className="flex flex-wrap justify-between gap-2">
								<span>
									{row.occurredOn} · {row.pending ? "Pending" : "Posted"}
								</span>
								<strong className="tabular-nums">
									{formatAmount(row.cents)}
								</strong>
							</div>
							<p>
								{row.description}
								{row.externalId && ` · ${row.externalId}`}
							</p>
							{original && (
								<div className="space-y-2 rounded-md border p-2">
									<p>
										Possible duplicate of {original.occurredOn} ·{" "}
										{original.description} · {formatAmount(original.cents)} ·{" "}
										{original.pending ? "Pending" : "Posted"}
									</p>
									{data.access.correct && (
										<div className="flex flex-wrap gap-2">
											{original.pending &&
												!row.pending &&
												row.cents === original.cents && (
													<button
														className={button}
														type="button"
														onClick={() =>
															save({
																action: "resolve",
																transactionId: row.id,
																resolution: "advance",
															})
														}
													>
														Replace pending
													</button>
												)}
											<button
												className={button}
												type="button"
												onClick={() =>
													save({
														action: "resolve",
														transactionId: row.id,
														resolution: "duplicate",
													})
												}
											>
												Mark duplicate
											</button>
											<button
												className={button}
												type="button"
												onClick={() =>
													save({
														action: "resolve",
														transactionId: row.id,
														resolution: "distinct",
													})
												}
											>
												Keep separate
											</button>
										</div>
									)}
								</div>
							)}
						</li>
					);
				})}
			</ul>
		</>
	);
}

function Uploader({ bank, data, refresh }: Props) {
	const [format, setFormat] = useState("csv");
	const [saved, setSaved] = useState("");
	const [preview, setPreview] = useState<StatementPreview>();
	const [error, setError] = useState("");
	const [status, setStatus] = useState("");
	const [busy, setBusy] = useState(false);
	const profiles = data.imports.filter(
		(row) => row.bankId === bank.id && row.mapping,
	);
	const profile = profiles.find((row) => row.id === saved)?.mapping;
	const columns = {
		date: "Date",
		description: "Description",
		amount: "Signed amount",
		debit: "Debit",
		credit: "Credit",
		externalId: "Transaction ID",
		status: "Status",
	};
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setError("");
		setStatus("");
		const form = event.currentTarget;
		const fields = new FormData(form);
		const file = fields.get("statement");
		if (!(file instanceof File) || !file.size || file.size > maxBytes) {
			setError("Select a file of at most 2 MB.");
			return;
		}
		fields.delete("statement");
		const mapping = mappingSchema.safeParse(
			Object.fromEntries([...fields].filter(([, value]) => Boolean(value))),
		);
		if (format === "csv" && !mapping.success) {
			setError(
				"Specify the date and description headers and either one signed amount or both debit and credit headers.",
			);
			return;
		}
		setBusy(true);
		try {
			const response = await fetch("/api/statements", {
				method: "POST",
				body: file,
				headers: {
					"X-Statement": encodeURIComponent(
						JSON.stringify({
							bankId: bank.id,
							format,
							mapping: format === "csv" ? mapping.data : undefined,
							confirmation: preview?.confirmation,
						}),
					),
				},
			});
			const result = await response.json();
			if (!response.ok) {
				setError(result.error ?? "Could not read this statement.");
				return;
			}
			if (preview) {
				setStatus(
					result.replayed
						? "This statement was already imported."
						: "Imported for review.",
				);
				setPreview(undefined);
				form.reset();
				await refresh();
			} else setPreview(result);
		} catch {
			setError(
				"Unable to confirm the result. Review source history and retry with the same file.",
			);
		} finally {
			setBusy(false);
		}
	}
	return (
		<form
			onSubmit={submit}
			onChange={() => {
				setPreview(undefined);
				setStatus("");
				setError("");
			}}
			className="rounded-xl border bg-card p-3"
		>
			<fieldset disabled={busy} className="min-w-0 space-y-3">
				<div className="grid gap-3 sm:grid-cols-2">
					<label>
						Format
						<select
							value={format}
							onChange={(event) => setFormat(event.target.value)}
							className={input}
						>
							<option value="csv">CSV</option>
							<option value="ofx">OFX</option>
						</select>
					</label>
					<label>
						Private statement
						<input
							type="file"
							className={input}
							name="statement"
							accept={format === "csv" ? ".csv" : ".ofx,.qfx"}
							required
						/>
					</label>
				</div>
				{format === "csv" && (
					<>
						{profiles.length > 0 && (
							<label className="block">
								Saved column mappings
								<select
									className={input}
									value={saved}
									onChange={(event) => setSaved(event.target.value)}
								>
									<option value="">New mapping</option>
									{profiles.map((row) => (
										<option key={row.id} value={row.id}>
											{row.createdAt.toISOString().slice(0, 10)} ·{" "}
											{row.mapping?.date} · {row.mapping?.description} ·{" "}
											{row.mapping?.amount ?? row.mapping?.credit}
										</option>
									))}
								</select>
							</label>
						)}
						<p>
							Enter header names. Use a signed amount or separate positive debit
							and credit columns.
						</p>
						<div
							className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4"
							key={saved}
						>
							{Object.entries(columns).map(([key, label]) => (
								<label key={key}>
									{label}
									<input
										className={input}
										name={key}
										defaultValue={
											profile?.[key as keyof typeof columns] ??
											(key === "description" || key === "date" ? label : "")
										}
										maxLength={100}
										required={key === "date" || key === "description"}
									/>
								</label>
							))}
							<label>
								Date order
								<select
									name="order"
									className={input}
									defaultValue={profile?.order ?? "iso"}
								>
									<option value="iso">ISO</option>
									<option value="mdy">Month first</option>
									<option value="dmy">Day first</option>
								</select>
							</label>
						</div>
					</>
				)}
				{preview && (
					<>
						<p className="font-semibold tabular-nums">
							{preview.bankSuffix && `Account ending ${preview.bankSuffix} · `}
							{preview.lines.length} rows · Net{" "}
							{formatAmount(preview.totalCents)}
						</p>
						<ul className={`${list} max-h-80 overflow-auto`}>
							{preview.lines.map((row) => (
								<li
									className="flex flex-wrap justify-between gap-2 p-2 [overflow-wrap:anywhere]"
									key={row.rowNumber}
								>
									<span>
										{row.rowNumber} · {row.occurredOn} · {row.description} ·{" "}
										{row.pending ? "Pending" : "Posted"}
									</span>
									<span className="tabular-nums">
										{formatAmount(row.cents)}
									</span>
								</li>
							))}
						</ul>
					</>
				)}
				{error && <p role="alert">{error}</p>}
				<p role="status">{busy ? "Working…" : status}</p>
				<button type="submit" className={primary}>
					{preview ? "Confirm import" : "Preview statement"}
				</button>
			</fieldset>
		</form>
	);
}
