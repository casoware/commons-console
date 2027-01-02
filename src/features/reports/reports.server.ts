import { and, asc, desc, eq, isNull, lte, type SQL, sql } from "drizzle-orm";
import { db } from "#/db";
import {
	allocations,
	association,
	attempts,
	bankAccounts,
	bankMatches,
	bankTransactions,
	budgetRevisions,
	deposits,
	journalEntries as entries,
	fiscalPeriods,
	funds,
	invoiceCharges,
	invoices,
	ledgerAccounts,
	journalLines as lines,
	payableCredits,
	payableEvidence,
	payablePayments,
	payables,
	receipts,
	stripePayouts,
} from "#/db/schema";
import { type Actor, can } from "../access/access-sql.server";
import { formatAmount } from "../accounting/journal";
import type { Tx } from "../billing/context.server";
import { requireBilling, total } from "../billing/model";
import { bucket, dayDistance } from "../payments/model";
import { recordedAddress } from "../properties/address";
import { rights } from "../vendors/rights.server";
import {
	categories,
	type Dataset,
	type Filters,
	type Report,
	type Row,
} from "./model";
import { reconciliations } from "./schema";

/** Rows of the receivables that no age holds. */
export const unapplied = "Unapplied";
export const postedLater = "Received, posted later";
export const undeposited = "Undeposited receipts";

export const buildReport = (tx: Tx, actor: Actor, filters: Filters) =>
	readRows(
		tx,
		{ view: can(actor, "accounting.view"), vendor: rights(actor).bills },
		filters,
	);
/** The rows of the books, under the rights to see them and the vendor bills. */
export async function readRows(
	tx: Tx,
	{ view, vendor }: { view: SQL<boolean>; vendor: SQL<boolean> },
	filters: Filters,
): Promise<Report> {
	const { from, to, fundId } = filters;
	const [permission] = await tx
		.select({ vendor })
		.from(association)
		.where(view);
	requireBilling(permission);
	const reports = Object.fromEntries(
		categories.map((k) => [k, []]),
	) as unknown as Dataset;
	const totals = {
		assets: 0,
		liabilities: 0,
		equity: 0,
		income: 0,
		expenses: 0,
		cash: 0,
	};
	const selected = (day: string) => day >= from && day <= to;
	const journal = await tx
		.select({ entry: entries, line: lines, kind: ledgerAccounts.kind })
		.from(lines)
		.innerJoin(entries, eq(entries.id, lines.entryId))
		.innerJoin(ledgerAccounts, eq(lines.accountId, ledgerAccounts.id))
		.where(
			and(
				view,
				lte(entries.accountingDate, to),
				fundId ? eq(lines.fundId, fundId) : undefined,
			),
		)
		.orderBy(
			asc(entries.accountingDate),
			asc(entries.postedAt),
			asc(entries.id),
			asc(lines.position),
		);
	const banks = await tx
		.select()
		.from(bankAccounts)
		.where(view)
		.orderBy(asc(bankAccounts.id));
	const cash = new Set(banks.map((b) => b.accountId));
	const dates = new Map(
		journal.map((j) => [j.entry.id, j.entry.accountingDate]),
	);
	const known = (id: string | null) => id && dates.has(id);
	// Undoing an opening balance corrects the opening, not the year's activity.
	const openings = new Set(
		journal.flatMap(({ entry: e }) => (e.kind === "opening" ? [e.id] : [])),
	);
	const opens = (e: { id: string; reversalOf: string | null }) =>
		openings.has(e.reversalOf ?? e.id);
	const accountTotals = new Map<
		string,
		{
			label: string;
			kind: string;
			balance: number;
			change: number;
			debit: number;
			credit: number;
		}
	>();
	const fundTotals = new Map<
		string,
		{ name: string; opening: number; closing: number }
	>();
	const bankMatched = new Set<string>();
	const lineMatched = new Set<string>();
	const history = await tx
		.select()
		.from(reconciliations)
		.where(
			and(
				view,
				isNull(reconciliations.reopenedAt),
				lte(reconciliations.endsOn, to),
			),
		)
		.orderBy(desc(reconciliations.endsOn));
	for (const r of history) {
		for (const m of r.statement.matches) {
			bankMatched.add(m.transactionId);
			for (const id of m.lineIds) lineMatched.add(id);
		}
		if (selected(r.endsOn) && !fundId) {
			reports.reconciliation.push({
				label: r.basis ? "Imported history settled" : "Statement closing",
				detail: r.startsOn + " · " + r.endsOn,
				date: r.endsOn,
				amount: r.statement.closing,
				statement: r.importId ?? undefined,
				reconciliation: r.id,
			});
			for (const [label, list] of [
				["Deposits in transit", r.snapshot.transit],
				["Outstanding withdrawals", r.snapshot.checks],
				["Adjustments", r.snapshot.adjustments],
			] as const)
				for (const l of list)
					reports.reconciliation.push({
						label,
						detail: l.reference,
						date: l.day,
						amount: l.amount,
						entry: l.entryId,
						reconciliation: r.id,
					});
		}
	}
	// Matches made while working on the next statement, as of the closing date.
	const working = await tx
		.select({
			transactionId: bankMatches.transactionId,
			lineId: bankMatches.lineId,
		})
		.from(bankMatches)
		.innerJoin(
			bankTransactions,
			eq(bankTransactions.id, bankMatches.transactionId),
		)
		.where(
			and(
				view,
				isNull(bankMatches.releasedAt),
				lte(bankTransactions.occurredOn, to),
			),
		);
	for (const m of working) {
		bankMatched.add(m.transactionId);
		lineMatched.add(m.lineId);
	}
	const exception = (label: string, row: Omit<Row, "label">) =>
		reports.exceptions.push({ label, ...row });
	if (!fundId) {
		const imported = await tx
			.select()
			.from(bankTransactions)
			.where(and(view, lte(bankTransactions.occurredOn, to)))
			.orderBy(asc(bankTransactions.id));
		for (const r of imported) {
			if (
				r.resolution === "advance" ||
				r.resolution === "duplicate" ||
				r.resolution === "excluded" ||
				bankMatched.has(r.id)
			)
				continue;
			exception(
				r.pending
					? "Pending bank activity"
					: r.candidateId && !r.resolution
						? "Possible duplicates"
						: r.cents > 0
							? "Unmatched deposits"
							: "New bank withdrawals",
				{
					date: r.occurredOn,
					detail: r.description,
					amount: r.cents,
					action:
						r.pending || (r.candidateId && !r.resolution)
							? "statements"
							: "reconcile",
				},
			);
		}
		for (const bank of banks) {
			const latest = history.find((r) => r.bankId === bank.id);
			const name =
				journal.find((j) => j.line.accountId === bank.accountId)?.line
					.accountName ?? bank.kind;
			const last = latest?.endsOn ?? "Never";
			reports.reconciliation.push({
				label: "Last reconciled",
				detail: name + " · " + last,
				amount: latest?.statement.closing ?? 0,
				reconciliation: latest?.id,
			});
			if (!latest || latest.endsOn < to)
				exception("Unreconciled registers", {
					detail: name + " · Last reconciled " + last,
					amount: latest?.statement.closing ?? 0,
					action: "reconcile",
				});
		}
	}
	const late = await tx
		.select()
		.from(invoiceCharges)
		.where(view)
		.orderBy(asc(invoiceCharges.position));
	const charged = new Map(late.map((row) => [row.id, row.invoiceId]));
	const debit = (j: (typeof journal)[number]) =>
		j.line.side === "debit" ? j.line.cents : -j.line.cents;
	const billPayments = await tx
		.select()
		.from(payablePayments)
		.where(vendor)
		.orderBy(asc(payablePayments.id));
	const billLink = new Map(
		billPayments.flatMap((p) =>
			[p.entryId, p.voidEntryId].map((id) => [id, p.payableId] as const),
		),
	);
	// An entry and its reversal never reach the bank when neither was matched.
	// Each register decides for itself: a transfer may be matched in just one.
	const register = (entryId: string, accountId: string) =>
		`${entryId}/${accountId}`;
	const settledEntries = new Set(
		journal
			.filter((j) => lineMatched.has(j.line.id))
			.map((j) => register(j.entry.id, j.line.accountId)),
	);
	const offset = new Set(
		journal.flatMap(({ entry: e, line: l }) => {
			if (!e.reversalOf || !known(e.reversalOf)) return [];
			const pair = [e.id, e.reversalOf].map((id) => register(id, l.accountId));
			return pair.some((key) => settledEntries.has(key)) ? [] : pair;
		}),
	);
	for (const item of journal) {
		const { entry: e, line: l, kind } = item;
		const signed = debit(item);
		const natural = kind === "asset" || kind === "expense" ? signed : -signed;
		const key = l.fundId + "/" + l.accountId;
		const account = accountTotals.get(key) ?? {
			label: l.fundCode + " · " + l.accountCode + " " + l.accountName,
			kind,
			balance: 0,
			change: 0,
			debit: 0,
			credit: 0,
		};
		account.balance = total([account.balance, signed]);
		const fund = fundTotals.get(l.fundId) ?? {
			name: l.fundName,
			opening: 0,
			closing: 0,
		};
		if (kind === "asset" || kind === "liability") {
			if (e.accountingDate < from || opens(e))
				fund.opening = total([fund.opening, signed]);
			fund.closing = total([fund.closing, signed]);
		}
		fundTotals.set(l.fundId, fund);
		if (kind === "asset") totals.assets = total([totals.assets, natural]);
		if (kind === "liability")
			totals.liabilities = total([totals.liabilities, natural]);
		if (cash.has(l.accountId)) {
			totals.cash = total([totals.cash, signed]);
			if (
				!opens(e) &&
				!lineMatched.has(l.id) &&
				!offset.has(register(e.id, l.accountId))
			)
				exception(
					signed > 0 ? "Deposits in transit" : "Outstanding withdrawals",
					{
						detail: e.reference,
						date: e.accountingDate,
						amount: signed,
						entry: e.id,
						action: "reconcile",
					},
				);
		}
		if (selected(e.accountingDate)) {
			if (kind === "income") totals.income = total([totals.income, natural]);
			if (kind === "expense")
				totals.expenses = total([totals.expenses, natural]);
			account.change = total([account.change, natural]);
			account.debit = total([account.debit, Math.max(signed, 0)]);
			account.credit = total([account.credit, Math.max(-signed, 0)]);
			const row = {
				date: e.accountingDate,
				entry: e.id,
				amount: signed,
				invoice:
					e.sourceType === "invoice" ? e.sourceId : charged.get(e.sourceId),
				payable: permission.vendor
					? e.sourceType === "payable"
						? e.sourceId
						: billLink.get(e.id)
					: undefined,
			};
			const ref = e.reference + " · " + e.sourceType;
			reports.journal.push({
				...row,
				label: ref,
				detail: account.label + " · " + l.side,
			});
			reports.ledger.push({
				...row,
				label: account.label,
				detail: ref + " · balance " + formatAmount(account.balance),
			});
			if (cash.has(l.accountId))
				reports.cash.push({ ...row, label: account.label, detail: ref });
			if (
				kind === "expense" &&
				e.kind !== "source" &&
				!(e.kind === "fee" && e.sourceType === "bank-line") &&
				!e.evidenceVersionId &&
				!e.reversalOf &&
				e.sourceType !== "payable.void"
			)
				exception("Missing receipts", {
					...row,
					detail: ref,
					action: "journal",
				});
			if (kind === "expense" && /uncategorized|suspense/i.test(l.accountName))
				exception("Uncategorized costs", {
					...row,
					detail: ref,
					action: "journal",
				});
		}
		accountTotals.set(key, account);
	}
	reports.ledger.sort((a, b) => a.label.localeCompare(b.label));
	let earnings = 0;
	for (const account of accountTotals.values()) {
		const { label, kind, balance, change, debit, credit } = account;
		reports.trial.push({
			label,
			detail:
				"Debit " +
				formatAmount(debit) +
				" · credit " +
				formatAmount(credit) +
				" · closing",
			amount: balance,
		});
		if (kind === "income" || kind === "expense") {
			reports.income.push({ label, detail: kind, amount: change });
			earnings = total([earnings, -balance]);
		} else {
			reports.balance.push({
				label,
				detail: kind,
				amount: kind === "asset" ? balance : -balance,
			});
			reports.carry.push({ label, detail: kind, amount: balance });
		}
	}
	requireBilling(
		total(reports.trial.map((r) => r.amount)) === 0,
		"The trial balance does not balance.",
	);
	totals.equity = total([totals.assets, -totals.liabilities]);
	reports.balance.push({
		label: "Accumulated results",
		detail: "Income less expenses through closing",
		amount: earnings,
	});
	reports.income.push({
		label: "Net income",
		detail: from + " – " + to,
		amount: total([totals.income, -totals.expenses]),
	});
	for (const [id, f] of fundTotals) {
		const earned = total(
			[...accountTotals.entries()]
				.filter(
					([key, a]) =>
						key.startsWith(id + "/") && ["income", "expense"].includes(a.kind),
				)
				.map(([, a]) => -a.balance),
		);
		reports.carry.push({
			label: f.name,
			detail: "Retained earnings · credit",
			amount: -earned,
		});
		reports.funds.push({
			label: f.name,
			detail:
				"Opening " +
				formatAmount(f.opening) +
				" · closing " +
				formatAmount(f.closing),
			amount: total([f.closing, -f.opening]),
		});
	}
	const [fiscal] = await tx
		.select()
		.from(fiscalPeriods)
		.where(and(view, lte(fiscalPeriods.startsOn, to)))
		.orderBy(desc(fiscalPeriods.startsOn))
		.limit(1);
	if (fiscal && to <= fiscal.yearEnd) {
		const budgets = await tx
			.selectDistinctOn([budgetRevisions.fundId, budgetRevisions.accountId], {
				item: budgetRevisions,
				account: ledgerAccounts,
				fund: funds,
			})
			.from(budgetRevisions)
			.innerJoin(
				ledgerAccounts,
				eq(ledgerAccounts.id, budgetRevisions.accountId),
			)
			.innerJoin(funds, eq(funds.id, budgetRevisions.fundId))
			.where(
				and(
					view,
					eq(budgetRevisions.yearEnd, fiscal.yearEnd),
					fundId ? eq(budgetRevisions.fundId, fundId) : undefined,
				),
			)
			.orderBy(
				asc(budgetRevisions.fundId),
				asc(budgetRevisions.accountId),
				desc(budgetRevisions.revision),
			);
		for (const { item, account, fund } of budgets) {
			const actual =
				accountTotals.get(item.fundId + "/" + item.accountId)?.change ?? 0;
			reports.budget.push({
				label: fund.code + " · " + account.name,
				detail:
					"Annual " +
					formatAmount(item.cents) +
					" · selected activity " +
					formatAmount(actual),
				amount:
					account.kind === "income" ? actual - item.cents : item.cents - actual,
			});
		}
	}
	const paid = await tx
		.select()
		.from(receipts)
		.where(view)
		.orderBy(asc(receipts.id));
	const valid = paid.filter((r) => known(r.entryId) && !known(r.reversalId));
	const active = new Set(valid.map((r) => r.id));
	const unposted = paid.filter(
		(r) =>
			r.receivedOn <= to &&
			!r.reversalId &&
			!r.imported &&
			!known(r.entryId) &&
			(!fundId || r.fundId === fundId),
	);
	const applied = await tx.select().from(allocations).where(view);
	const bills = await tx
		.select()
		.from(invoices)
		.where(view)
		.orderBy(asc(invoices.number));
	for (const bill of bills) {
		if (!bill.entryId || known(bill.voidEntryId)) continue;
		// A payment can post before its invoice or a late charge does. The ledger
		// holds it against what owners owe from that day on.
		const ahead = !known(bill.entryId);
		const ref =
			bill.snapshot.policy.prefix + String(bill.number).padStart(5, "0");
		const detail = bill.snapshot.property
			? recordedAddress(bill.snapshot.property)
			: bill.snapshot.recipient.name;
		const links = { invoice: bill.id, entry: bill.entryId ?? undefined };
		const parts = [
			...bill.installments.map((part, position) => ({
				...part,
				position,
				late: false,
				stands: !ahead,
			})),
			...late
				.filter((charge) => charge.invoiceId === bill.id)
				.map(({ position, day, cents, entryId, removalId }) => ({
					position,
					dueOn: day,
					cents,
					late: true,
					stands: known(entryId) && !known(removalId),
				})),
		];
		const charges = parts.map(({ position, ...part }) => {
			const amount = total([
				part.stands ? part.cents : 0,
				...applied
					.filter(
						(a) =>
							a.invoiceId === bill.id &&
							a.position === position &&
							active.has(a.receiptId),
					)
					.map((a) => -a.cents),
			]);
			if (amount) {
				const age = dayDistance(part.dueOn, to);
				const item = {
					...links,
					who: detail,
					home: bill.propertyId ?? bill.payerId,
					fund: bill.fundId,
					number: part.late ? `${ref} late charge` : ref,
					detail: ref + " · " + detail,
					date: part.dueOn,
					amount,
				};
				reports.receivable.push({ ...item, label: bucket(age) });
				if (age > 0 && part.stands)
					exception("Overdue balances", { ...item, action: "billing" });
			}
			return amount;
		});
		if (ahead) continue;
		// The association had this money by then, and the books show it later.
		for (const payment of unposted) {
			const amount = total(
				applied
					.filter((a) => a.invoiceId === bill.id && a.receiptId === payment.id)
					.map((a) => a.cents),
			);
			if (amount)
				reports.receivable.push({
					...links,
					label: postedLater,
					who: detail,
					home: bill.propertyId ?? bill.payerId,
					fund: bill.fundId,
					number: ref,
					detail: payment.payer.name + " · " + payment.reference,
					date: payment.receivedOn,
					amount: -amount,
				});
		}
		if (bill.runId && selected(bill.issueDate))
			reports.roll.push({
				...links,
				date: bill.issueDate,
				label: ref + " · " + detail,
				detail: [
					`Assessed ${formatAmount(bill.totalCents)}`,
					...parts.flatMap((part) =>
						part.late && part.stands
							? [`late charge ${formatAmount(part.cents)}`]
							: [],
					),
					"outstanding",
				].join(" · "),
				amount: total(charges),
			});
	}
	for (const payment of paid) {
		const day = dates.get(payment.entryId);
		// Credit from a removed charge is money that was counted already.
		if (!day || payment.kind === "freed") continue;
		const detail = payment.payer.name + " · " + payment.reference;
		if (selected(day))
			reports.payments.push({
				label: payment.kind,
				detail,
				date: day,
				entry: payment.entryId,
				amount: payment.amount,
			});
		const reversed = payment.reversalId && dates.get(payment.reversalId);
		if (reversed && selected(reversed)) {
			const r = {
				date: reversed,
				detail,
				entry: payment.reversalId ?? undefined,
				amount: -payment.amount,
			};
			const label = payment.returnId ? "Returned" : "Reversed";
			reports.payments.push({ ...r, label });
			exception(
				payment.returnId ? "Returned payments" : "Returns and corrections",
				{ ...r, action: "billing" },
			);
		}
	}
	const credits = new Map<string, number>();
	for (const r of valid)
		if (r.creditDelta) {
			const key = r.fundId + "/" + r.payerId + "/" + r.propertyId;
			credits.set(key, total([credits.get(key) ?? 0, r.creditDelta]));
		}
	for (const [key, amount] of credits)
		if (amount) {
			const r = valid.find(
				(r) => r.fundId + "/" + r.payerId + "/" + r.propertyId === key,
			);
			if (r)
				reports.receivable.push({
					label: unapplied,
					detail: r.payer.name,
					fund: r.fundId,
					entry: r.entryId,
					amount: -amount,
				});
		}
	const batches = await tx
		.select()
		.from(deposits)
		.where(view)
		.orderBy(asc(deposits.id));
	const held = (batch: (typeof batches)[number], payment: { id: string }) =>
		batch.reversedReceipts?.includes(payment.id) ?? false;
	for (const deposit of batches) {
		if (!known(deposit.entryId)) continue;
		const amount = total(
			paid
				.filter(
					(p) =>
						(p.depositId === deposit.id || held(deposit, p)) &&
						known(p.entryId),
				)
				.map((p) => p.amount),
		);
		if (selected(deposit.depositedOn))
			reports.deposits.push({
				label: "Deposit batch",
				detail: deposit.reference,
				date: deposit.depositedOn,
				amount,
				entry: deposit.entryId,
			});
		const day = deposit.reversalId && dates.get(deposit.reversalId);
		if (day && selected(day))
			reports.deposits.push({
				label: "Deposit reversed",
				detail: deposit.reference,
				date: day,
				amount: -amount,
				entry: deposit.reversalId ?? undefined,
			});
	}
	for (const r of valid.filter(
		(r) =>
			!r.imported &&
			["external", "check", "cash"].includes(r.kind) &&
			!batches.some(
				(b) =>
					known(b.entryId) &&
					(b.id === r.depositId || (held(b, r) && !known(b.reversalId))),
			),
	))
		exception(undeposited, {
			detail: r.payer.name + " · " + r.reference,
			entry: r.entryId,
			date: r.receivedOn,
			amount: r.amount,
			action: "billing",
		});
	const unresolved = await tx
		.select({ invoice: attempts.invoiceId, change: attempts.adjustment })
		.from(attempts)
		.innerJoin(invoices, eq(invoices.id, attempts.invoiceId))
		.where(
			and(
				view,
				sql`${attempts.adjustment} is not null`,
				fundId ? eq(invoices.fundId, fundId) : undefined,
			),
		);
	for (const row of unresolved)
		if (row.change)
			exception("Processor adjustments", {
				detail: "Review invoice and fee split",
				invoice: row.invoice,
				amount: row.change.movement.amount,
				action: "processor",
			});
	for (const payout of await tx
		.select()
		.from(stripePayouts)
		.where(view)
		.orderBy(asc(stripePayouts.id))) {
		if (
			payout.entryId &&
			known(payout.entryId) &&
			selected(dates.get(payout.entryId) ?? "")
		)
			reports.deposits.push({
				label: "Stripe payout",
				detail: payout.remoteId,
				date: payout.arrival,
				entry: payout.entryId,
				amount: total(
					journal
						.filter(
							(j) =>
								j.entry.id === payout.entryId && cash.has(j.line.accountId),
						)
						.map(debit),
				),
			});
		else if (!payout.entryId && !fundId && payout.arrival <= to)
			exception("Unmatched payouts", {
				date: payout.arrival,
				detail: payout.remoteId,
				amount: payout.amount,
				action: "processor",
			});
	}
	if (permission.vendor) {
		const vendorBills = await tx
			.select()
			.from(payables)
			.where(vendor)
			.orderBy(asc(payables.id));
		const credits = await tx.select().from(payableCredits).where(vendor);
		const evidence = await tx
			.select({ id: payableEvidence.payableId })
			.from(payableEvidence)
			.where(vendor);
		const spend = new Map<string, number>();
		for (const bill of vendorBills) {
			if (fundId && bill.fundId !== fundId) continue;
			const label = bill.payee + " · " + bill.invoiceNumber;
			const links = {
				payable: bill.id,
				detail: label,
				entry: bill.entryId ?? undefined,
				action: "vendors" as const,
			};
			if (bill.state === "review")
				exception("Awaiting approval", { ...links, amount: bill.cents });
			if (
				!evidence.some((e) => e.id === bill.id) &&
				!["rejected", "returned", "void"].includes(bill.state)
			)
				exception("Missing receipts", { ...links, amount: bill.cents });
			if (!known(bill.entryId) || bill.kind === "credit") continue;
			const recorded = billPayments.filter((p) => p.payableId === bill.id);
			const payments = recorded.filter(
				(p) => known(p.entryId) && !known(p.voidEntryId),
			);
			const reductions = credits
				.filter((c) => c.originalId === bill.id)
				.map((c) => vendorBills.find((b) => b.id === c.payableId))
				.flatMap((c) =>
					c && known(c.entryId) && !known(c.voidEntryId) ? [c.cents] : [],
				);
			// A voided bill owes nothing from the date of its reversal.
			const amount = known(bill.voidEntryId)
				? 0
				: total([
						bill.cents,
						...payments.map((p) => -p.cents),
						...reductions.map((n) => -n),
					]);
			if (amount) {
				reports.payable.push({
					...links,
					who: bill.payee,
					fund: bill.fundId,
					number: bill.invoiceNumber,
					label: bill.dueDate
						? bucket(dayDistance(bill.dueDate, to))
						: "No due date",
					date: bill.dueDate ?? undefined,
					amount,
				});
				exception(
					bill.dueDate && bill.dueDate < to
						? "Overdue payables"
						: "Upcoming bills",
					{ ...links, date: bill.dueDate ?? undefined, amount },
				);
			}
			if (bill.vendorId)
				// A void comes off in the period it posts, as in the ledger.
				for (const p of recorded)
					for (const [entry, cents] of [
						[p.entryId, p.cents],
						[p.voidEntryId, -p.cents],
					] as const)
						if (entry && selected(dates.get(entry) ?? ""))
							spend.set(
								bill.vendorId,
								total([spend.get(bill.vendorId) ?? 0, cents]),
							);
		}
		for (const [id, amount] of spend)
			reports.vendors.push({
				label: vendorBills.find((b) => b.vendorId === id)?.payee ?? "Vendor",
				detail: "Paid in selected period",
				amount,
				action: "vendors",
			});
	}
	return { filters, reports, totals, privateVendors: permission.vendor };
}
export async function readReport(actor: Actor, filters: Filters) {
	return db.transaction((tx) => buildReport(tx, actor, filters), {
		isolationLevel: "repeatable read",
		accessMode: "read only",
	});
}
