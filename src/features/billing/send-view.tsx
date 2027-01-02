import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { input, primary } from "#/features/accounting/style";
import { fileOf } from "#/features/references/names";
import { willHold } from "../outbound/model";
import { type Books, link, Pdf, type Screen, value } from "./controls";

// Sends the given issued invoices that have no delivery yet. The server checks
// each one again, so anything already sent is left alone.
export function SendInvoices({
	books,
	save,
	rows,
	runId,
}: {
	books: Books;
	save: Screen["save"];
	rows: Books["undelivered"];
	runId?: string;
}) {
	if (!books.access.send || !rows.length) return null;
	const email = rows.filter((row) => row.method === "email");
	const held = email.filter((row) => row.withheld).length;
	const paper = rows.filter((row) => row.method === "postal");
	const mailable = paper.filter((row) => row.mailable);
	const invoice = (id: string) => books.invoices.find((row) => row.id === id);
	return (
		<section className="space-y-3 rounded-lg border p-3">
			<h3 className="font-semibold">
				{runId ? "Send all unsent" : "Send selected"} · {rows.length}
			</h3>
			<p>
				{email.length} by email · {paper.length} on paper
			</p>
			{!!email.length && (
				<form
					className="space-y-2"
					key={email.map((row) => row.id).join()}
					onSubmit={(event) => {
						event.preventDefault();
						void save({
							action: "send",
							method: "email",
							ids: email.map((row) => row.id),
						});
					}}
				>
					<label className="flex items-center gap-2">
						<input type="checkbox" required /> Email {email.length}{" "}
						{email.length === 1 ? "recipient" : "recipients"} now
					</label>
					{!!held && <p role="status">{willHold(held, email.length)}</p>}
					<button type="submit" className={primary}>
						Send {email.length} by email
					</button>
				</form>
			)}
			{!!paper.length && (
				<div className="space-y-2">
					<details>
						<summary className="cursor-pointer">
							Paper needed · {paper.length}
						</summary>
						{paper.map((row) => {
							const record = invoice(row.id);
							if (!record) return null;
							return (
								<p key={row.id} className="border-t py-1">
									{books.access.export ? (
										<Pdf
											type="invoice"
											id={row.id}
											title={record.displayNumber}
										/>
									) : (
										record.displayNumber
									)}{" "}
									· {record.snapshot.property ?? record.snapshot.recipient.name}{" "}
									·{" "}
									{row.emailable
										? "Set to paper"
										: "No email address with permission"}
									{!row.mailable && " · No usable mailing address"}
								</p>
							);
						})}
					</details>
					{runId && books.access.export && (
						<a
							target="_blank"
							rel="noreferrer"
							href={fileOf("billing", runId, { type: "paper" })}
							className={link}
						>
							Print these {paper.length}
						</a>
					)}
					{!!mailable.length && (
						<form
							className="flex flex-wrap items-end gap-2"
							onSubmit={(event) => {
								event.preventDefault();
								void save({
									action: "send",
									method: "postal",
									ids: mailable.map((row) => row.id),
									sentOn: value(new FormData(event.currentTarget), "sentOn"),
								});
							}}
						>
							<label>
								Mailed on
								<input
									name="sentOn"
									type="date"
									required
									max={books.access.today}
									className={input}
								/>
							</label>
							<button type="submit" className={primary}>
								Record {mailable.length} as mailed
							</button>
						</form>
					)}
				</div>
			)}
		</section>
	);
}

// Counts invoices by their latest delivery and refreshes while emails wait.
export function DeliveryProgress({
	books,
	runId,
}: {
	books: Books;
	runId?: string;
}) {
	const cache = useQueryClient();
	const counts = { queued: 0, held: 0, sent: 0, mailed: 0, uncertain: 0 };
	const latest = new Map<string, Books["deliveries"][number]>();
	for (const row of books.deliveries)
		if (row.invoiceId && !latest.has(row.invoiceId))
			latest.set(row.invoiceId, row);
	for (const invoice of books.invoices) {
		if (!invoice.entryId || invoice.voidEntryId) continue;
		if (runId && invoice.runId !== runId) continue;
		const state = latest.get(invoice.id)?.state;
		if (state === "queued") counts.queued++;
		else if (state === "restricted") counts.held++;
		else if (state === "accepted") counts.sent++;
		else if (state === "recorded") counts.mailed++;
		else if (state === "uncertain") counts.uncertain++;
	}
	const waiting = counts.queued > 0;
	useEffect(() => {
		if (!waiting) return;
		const timer = setInterval(
			() => void cache.invalidateQueries({ queryKey: ["billing"] }),
			5000,
		);
		return () => clearInterval(timer);
	}, [cache, waiting]);
	const parts = [
		counts.queued && `${counts.queued} waiting to send`,
		counts.held && `${counts.held} held, because mail is limited`,
		runId && counts.sent && `${counts.sent} emailed`,
		runId && counts.mailed && `${counts.mailed} mailed`,
		counts.uncertain && `${counts.uncertain} to check for arrival`,
	].filter(Boolean);
	if (!parts.length) return null;
	return <p role="status">Delivery · {parts.join(" · ")}</p>;
}
