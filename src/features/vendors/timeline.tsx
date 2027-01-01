import { useQuery } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { useState } from "react";
import { formatAmount } from "../accounting/journal";
import { recordUrl } from "../correspondence/panel";
import { readDirectory } from "./vendors.functions";
import { hint, row } from "./view";
export function Activity({ id }: { id: string }) {
	const [open, show] = useState(false);
	const { user, access } = useRouteContext({ from: "/app" });
	const query = useQuery({
		queryKey: ["vendor-activity", user.id, access.officeId],
		queryFn: () => readDirectory({ data: { contracts: true } }),
		enabled: open,
		refetchInterval: open ? 30000 : false,
		retry: false,
		gcTime: 0,
	});
	const data = query.data;
	return (
		<details onToggle={(e) => show(e.currentTarget.open)}>
			<summary className="cursor-pointer font-semibold">
				Activity and obligations
			</summary>
			{open &&
				(query.isError ? (
					<p>Activity unavailable.</p>
				) : !data ? (
					<p>Checking records…</p>
				) : (
					<History id={id} data={data} />
				))}
		</details>
	);
}

function History({
	id,
	data,
}: {
	id: string;
	data: Awaited<ReturnType<typeof readDirectory>>;
}) {
	const bids = data.contracts.proposals.filter((p) => p.vendorId === id);
	const records = data.contracts.history.filter((h) => h.vendorId === id);
	const bills = data.bills.filter((b) => b.vendorId === id);
	const service = [
		...records.filter((r) => r.kind === "service").map((r) => r.effective),
		...bills
			.filter((b) => b.entryId && b.kind !== "credit" && b.state !== "void")
			.map((b) => b.serviceDate),
	]
		.filter((d) => d <= data.contracts.today)
		.sort()
		.at(-1);
	const years = data.timeline.years.filter((y) => y.vendor === id);
	const items: {
		id: string;
		day: string;
		title: string;
		view: React.ReactNode;
	}[] = [];
	for (const b of bids) {
		const award = data.contracts.contracts.find((c) => c.bidId === b.id);
		items.push({
			id: b.id,
			day: b.received,
			title: `Proposal · ${b.project}`,
			view: (
				<p>
					{b.scope} · {formatAmount(b.cents)} · {b.basis}
				</p>
			),
		});
		if (award)
			items.push({
				id: award.id,
				day: award.starts,
				title: `Contract · ${b.project}`,
				view: (
					<>
						<p>
							{award.rationale} · {formatAmount(b.cents)} · {b.basis}
						</p>
						{award.resolutionId && (
							<a
								className="underline"
								href={recordUrl("resolution", award.resolutionId)}
							>
								{award.resolution}
							</a>
						)}
						<p>
							{[
								award.ends && `Ends ${award.ends}`,
								award.renewBy && `Renew by ${award.renewBy}`,
								award.cancelBy && `Cancel by ${award.cancelBy}`,
							]
								.filter(Boolean)
								.join(" · ")}
						</p>
					</>
				),
			});
	}
	for (const r of records) {
		const attachment = data.contracts.attachments.find(
			(f) => f.recordId === r.id,
		);
		items.push({
			id: r.id,
			day: r.effective,
			title: `${r.kind} · ${r.label}`,
			view: (
				<>
					<p>{r.details}</p>
					{attachment && (
						<a
							className="underline"
							href={`/api/vendor-record?id=${attachment.id}`}
						>
							{attachment.name}
						</a>
					)}
				</>
			),
		});
	}
	for (const b of bills) {
		const code = data.accounts.find((a) => a.id === b.accountId),
			fund = data.funds.find((f) => f.id === b.fundId);
		const credit = data.credits.find((c) => c.payableId === b.id);
		const payments = data.paid.filter((p) => p.payment.payableId === b.id);
		items.push({
			id: b.id,
			day: b.serviceDate,
			title: `${b.kind} · ${b.invoiceNumber}`,
			view: (
				<>
					<div className={row}>
						<a className="underline" href={recordUrl("payable", b.id)}>
							{b.state} · {formatAmount(b.cents)}
						</a>
						{credit && (
							<a
								className="underline"
								href={recordUrl("payable", credit.originalId)}
							>
								Original bill
							</a>
						)}
						{b.entryId && (
							<a className="underline" href={recordUrl("entry", b.entryId)}>
								{fund?.code} · {code?.code} {code?.name}
							</a>
						)}
						{b.voidEntryId && (
							<a className="underline" href={recordUrl("entry", b.voidEntryId)}>
								Reversal
							</a>
						)}
					</div>
					{(b.state === "approved" || b.state === "partial") && (
						<strong>
							Open {formatAmount(b.cents - b.settled)}{" "}
							{b.dueDate && ` · Due ${b.dueDate}`}
						</strong>
					)}
					{data.links
						.filter((l) => l.payableId === b.id)
						.map((l) => (
							<a
								key={l.id}
								className="block underline"
								href={recordUrl("thread", l.threadId)}
							>
								{l.subject}
							</a>
						))}
					{data.uploads
						.filter((l) => l.payableId === b.id)
						.map((l) => (
							<a
								key={l.id}
								className="block underline"
								href={`/api/payable-evidence?id=${l.id}`}
							>
								{l.name}
							</a>
						))}
				</>
			),
		});
		for (const { lineId, accountingDate, payment: p } of payments) {
			const match = data.timeline.matches.find((m) => m.line === lineId);
			const undone = data.voids.find((v) => v.entryId === p.voidEntryId);
			items.push({
				id: p.id,
				day: accountingDate,
				title: `Payment · ${b.invoiceNumber}`,
				view: (
					<div className={row}>
						<a className="underline" href={recordUrl("entry", p.entryId)}>
							{formatAmount(p.cents)} · Paid {p.paidOn}
						</a>
						<a
							className="underline"
							href={`/app/accounting?register=${p.bankId}`}
						>
							Bank register
						</a>
						{undone ? (
							<a
								className="underline"
								href={recordUrl("entry", undone.entryId)}
							>
								Voided {undone.accountingDate} · {undone.reason}
							</a>
						) : match?.statement ? (
							<a
								className="underline"
								href={`/api/statements?id=${match.statement}`}
							>
								Matched · {match.day} · {match.transaction.slice(0, 8)}
							</a>
						) : match ? (
							<span>
								Matched · {match.day} · {match.transaction.slice(0, 8)}
							</span>
						) : (
							<span>Awaiting match</span>
						)}
					</div>
				),
			});
		}
	}
	return (
		<div className="mt-3 grid min-w-0 gap-3">
			<p>Last service · {service ?? "None recorded"}</p>
			{years.map((y) => (
				<div key={y.through} className={row}>
					<strong>
						FY ending {y.through} · Paid {formatAmount(BigInt(y.cents))}
					</strong>
					{y.download &&
						["csv", "pdf"].map((format) => (
							<a
								key={format}
								className="underline"
								href={`/api/financial?report=vendors&from=${y.starts}&to=${y.through}&format=${format}`}
							>
								Vendor totals {format.toUpperCase()}
							</a>
						))}
				</div>
			))}
			{items
				.sort((a, b) => b.day.localeCompare(a.day))
				.map((item) => (
					<article key={item.id} className="grid gap-1 border-t pt-2">
						<p className={hint}>{item.day}</p>
						<strong>{item.title}</strong>
						{item.view}
					</article>
				))}
		</div>
	);
}
