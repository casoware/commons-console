import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
	archiveRecords as archive,
	fiscalPeriods,
	funds,
	journalLines,
	ledgerAccounts,
	postingMappings,
} from "#/db/schema";
import { linkFees } from "../accounting/fees.server";
import { formatAmount } from "../accounting/journal";
import { postEntries } from "../accounting/journal.server";
import { fingerprint } from "../billing/context.server";
import {
	add,
	type Batch,
	type Context,
	empty,
	permission,
} from "./batch.server";
import { columnsOf, given, groupBy, readFee, readField } from "./cells";
import { check, widest } from "./files.server";
import type { Outcome } from "./history-model";
import {
	type Deposit,
	deposits,
	draw,
	noFeeAccount,
	retie,
	rowId,
	type Tied,
	tie,
} from "./payments.server";

// Adds the fees a processor kept to payments that are already imported. Nothing
// posted changes: each deposit gets one entry of its own. It puts the fee with
// the expenses and, for payments that were not matched to the deposit before,
// moves what they took from another account to the account of the deposit.
export async function fees(c: Context): Promise<Batch> {
	const { tx, a, options, data, created } = c;
	const { plan } = options;
	check(plan.type === "fees");
	const gate = permission(a, [
		"accounting.view",
		"accounting.post",
		"accounting.correct",
	]);
	const sheet = data[plan.sheet]?.data;
	const { mapping } = plan;
	check(
		sheet?.[plan.header] &&
			Object.values(mapping).every((from) =>
				columnsOf(from).every((i) => i < widest(sheet)),
			),
		"Check the header and selected columns.",
	);
	check(
		mapping.fee !== undefined || mapping.deposit !== undefined,
		"Choose the column with the fee, or the one that names the deposit of each payment.",
	);
	const imported = new Map(
		(
			await tx
				.select()
				.from(archive)
				.where(
					and(gate, isNull(archive.undoneAt), eq(archive.category, "payment")),
				)
		).map((r) => [r.external, r]),
	);
	const book = await deposits(tx, gate);
	const known = new Map(book.map((d) => [d.id, d]));
	const exceptions = new Map((plan.rows ?? []).map((r) => [r.row, r]));
	const outcomes: Outcome[] = [],
		blockers: string[] = [];
	const totals = empty();
	type Item = Tied & {
		outcome: Outcome;
		payment: typeof archive.$inferSelect;
	};
	const items: Item[] = [];
	const seen = new Set<string>();
	let missing = 0;
	const leave = (outcome: Outcome, reason: string) => {
		outcome.outcome = `Left out · ${reason}`;
		totals.skipped++;
	};
	for (const [i, cells] of sheet.slice(plan.header + 1).entries()) {
		if (!cells.some((x) => x.trim())) continue;
		const number = i + plan.header + 2;
		const read = (field: keyof typeof mapping) =>
			readField(cells, mapping[field]);
		const id =
			mapping.id === undefined
				? rowId(options, plan.sheet, number)
				: read("id");
		const payment = imported.get(id);
		const outcome: Outcome = {
			row: number,
			label: [mapping.id === undefined ? "" : id, payment?.label]
				.filter(Boolean)
				.join(" · "),
			outcome: "",
			notes: [],
			issues: [],
		};
		outcomes.push(outcome);
		const issue = (text: string) => {
			outcome.issues.push(text);
			blockers.push(`Row ${number}: ${text}`);
		};
		const exception = exceptions.get(number);
		if (exception && "skip" in exception) {
			leave(outcome, exception.skip);
			continue;
		}
		if (!payment?.cents) {
			missing++;
			leave(outcome, "No imported payment has this record ID");
			continue;
		}
		outcome.label = `${outcome.label} · ${payment.day} · ${formatAmount(payment.cents)}`;
		if (seen.has(id)) {
			issue("This payment is listed twice.");
			continue;
		}
		seen.add(id);
		const stated = !!given(read("fee"));
		const fee = readFee(read("fee"));
		if (fee === null || fee >= payment.cents) {
			issue(
				fee === null
					? `Check the processing fee "${read("fee")}".`
					: "The processing fee must be less than the payment.",
			);
			continue;
		}
		if (payment.feeCents) {
			if (stated && fee !== payment.feeCents)
				issue(
					`A fee of ${formatAmount(payment.feeCents)} is already recorded. Undo its batch to change it.`,
				);
			else
				leave(
					outcome,
					`The fee of ${formatAmount(payment.feeCents)} is already recorded`,
				);
			continue;
		}
		if (payment.entryId && !payment.receiptId) {
			issue(
				"This payment was posted on its own, without an imported ledger row. Undo its batch and import it again with its fee.",
			);
			continue;
		}
		// An earlier match stands, unless the file names the deposit.
		const before = payment.ledgerId ? known.get(payment.ledgerId) : undefined;
		if (before) before.claimed -= payment.cents;
		items.push({
			row: {},
			outcome,
			payment,
			issue,
			day: payment.day,
			cents: payment.cents,
			fee,
			stated,
			deposit: read("deposit") || (before?.external ?? ""),
		});
	}
	check(outcomes.length, "No data rows.");
	const warnings = book.length
		? tie(book, items, mapping.fee === undefined)
		: [];
	if (!book.length)
		blockers.push(
			"No imported ledger row is a deposit. Fees are added to the deposits of an imported ledger.",
		);
	const loose = items.filter(
		(item) => !item.row.ledgerId && !item.outcome.issues.length,
	);
	for (const item of loose)
		leave(item.outcome, "No deposit of the imported ledger matches it");
	const lost = loose.filter((item) => item.fee);
	if (lost.length)
		warnings.push(
			`${lost.length} ${lost.length === 1 ? "fee is" : "fees are"} not recorded, ${formatAmount(lost.reduce((sum, item) => sum + item.fee, 0))} in all, because no deposit matches the payment. Choose the column that names the deposit.`,
		);
	if (missing)
		warnings.push(
			`${missing} ${missing === 1 ? "row names" : "rows name"} no imported payment.`,
		);

	// What each payment took, and from which account, while its entry stands.
	const entryIds = items.flatMap(({ payment: p }) =>
		p.entryId ? [p.entryId] : [],
	);
	const taken = groupBy(
		entryIds.length
			? await tx
					.select({
						entryId: journalLines.entryId,
						accountId: journalLines.accountId,
						fundId: journalLines.fundId,
						cents: journalLines.cents,
					})
					.from(journalLines)
					.where(
						and(
							gate,
							inArray(journalLines.entryId, entryIds),
							eq(journalLines.side, "debit"),
							sql`not exists(select 1 from journal_entry r where r.reversal_of=${journalLines.entryId})`,
						),
					)
			: [],
		(line) => line.entryId,
	);
	type Group = {
		deposit: Deposit;
		items: Item[];
		fee: number;
		lines: { accountId: string; cents: number }[];
	};
	const groups: Group[] = [];
	for (const [id, members] of groupBy(
		items.filter((item) => item.row.ledgerId),
		(item) => item.row.ledgerId ?? null,
	)) {
		const deposit = id && known.get(id);
		if (!deposit) continue;
		const fee = members.reduce((sum, item) => sum + item.fee, 0);
		if (!fee) {
			for (const item of members)
				leave(
					item.outcome,
					deposit.fee
						? "The ledger row already holds the fee"
						: `No fee. The payments equal the deposit of ${deposit.day}`,
				);
			continue;
		}
		const sums = new Map<string, number>();
		const move = (accountId: string, cents: number) =>
			sums.set(accountId, (sums.get(accountId) ?? 0) + cents);
		let drawn = -fee;
		for (const item of members) {
			const { payment } = item;
			const own = (payment.entryId && taken.get(payment.entryId)) || [];
			if (own.some((line) => line.fundId !== deposit.fundId))
				item.issue("The deposit and the payment belong to different funds.");
			if (payment.ledgerId !== deposit.id)
				for (const line of own) {
					move(line.accountId, -line.cents);
					drawn += line.cents;
				}
			totals.rows++;
			item.outcome.outcome = item.fee
				? `Records a processing fee of ${formatAmount(item.fee)}`
				: "Ties the payment to its deposit";
			item.outcome.notes.push(
				`In the ledger: ${deposit.label}, ${deposit.day}, ${formatAmount(deposit.cents)}`,
			);
		}
		if (drawn)
			for (const part of draw(deposit, drawn)) move(part.accountId, part.cents);
		groups.push({
			deposit,
			items: members,
			fee,
			lines: [...sums]
				.map(([accountId, cents]) => ({ accountId, cents }))
				.filter((line) => line.cents),
		});
		totals.fees = add(totals.fees ?? "0", fee);
		totals.debits = add(totals.debits, fee);
	}
	totals.counts.fee = groups.length;
	const chart = await tx
		.select({
			id: funds.id,
			code: funds.code,
			account: ledgerAccounts.id,
		})
		.from(funds)
		.leftJoin(
			postingMappings,
			and(
				eq(postingMappings.fundId, funds.id),
				eq(postingMappings.purpose, "processorFees"),
			),
		)
		.leftJoin(
			ledgerAccounts,
			and(
				eq(ledgerAccounts.id, postingMappings.accountId),
				eq(ledgerAccounts.active, true),
			),
		)
		.where(and(gate, eq(funds.active, true)))
		.orderBy(funds.id);
	// Years that are missing are added with the entries. Closed ones stay closed.
	const closed = await tx
		.select()
		.from(fiscalPeriods)
		.where(and(gate, eq(fiscalPeriods.locked, true)))
		.orderBy(fiscalPeriods.id);
	const general = new Set<string>();
	for (const { deposit } of groups) {
		const fund = chart.find((f) => f.id === deposit.fundId);
		if (!fund?.account) general.add(noFeeAccount(fund?.code ?? ""));
		if (
			closed.some((p) => p.startsOn <= deposit.day && p.endsOn >= deposit.day)
		)
			general.add(`The accounting period that holds ${deposit.day} is closed.`);
	}
	// A declared opening covers assets and liabilities. A fee moves money between
	// expense and income, unless the payments had been posted against another
	// account.
	const declared = groups.length
		? await tx
				.select({ id: ledgerAccounts.id })
				.from(ledgerAccounts)
				.where(
					and(
						gate,
						inArray(ledgerAccounts.kind, ["asset", "liability"]),
						inArray(
							ledgerAccounts.id,
							groups.flatMap(({ lines }) => lines.map((l) => l.accountId)),
						),
					),
				)
				.limit(1)
		: [];
	blockers.unshift(...general);
	if (!groups.length && !blockers.length)
		blockers.push("There is no fee to record. Every row is left out.");

	async function write(runId: string) {
		const own = groups.map((group) => ({ ...group, id: randomUUID() }));
		const entries = await postEntries(
			tx,
			a,
			own.map(({ id, deposit, items: members, fee, lines }) => ({
				sourceType: "migration",
				sourceId: id,
				kind: "source",
				currency: "USD",
				accountingDate: deposit.day,
				importDate: c.today,
				reference: `Processing fee · ${deposit.external}`.slice(0, 120),
				memo: `Kept by the processor from ${members.length} imported ${members.length === 1 ? "payment" : "payments"} of this deposit`,
				lines: [
					{
						fundId: deposit.fundId,
						side: "debit",
						cents: fee,
						purpose: "processorFees",
					},
					...lines.map(({ accountId, cents }) => ({
						fundId: deposit.fundId,
						side: cents > 0 ? ("debit" as const) : ("credit" as const),
						cents: Math.abs(cents),
						accountId,
					})),
				],
			})),
		);
		created.entries += entries.length;
		await linkFees(
			tx,
			gate,
			own.map(({ deposit, fee }, i) => ({
				line: deposit.line,
				entry: entries[i].id,
				cents: fee,
			})),
		);
		for (let from = 0; from < own.length; from += 500)
			await tx.insert(archive).values(
				own
					.slice(from, from + 500)
					.map(({ id, deposit, items: [first], fee }, i) => ({
						id,
						runId,
						row: first.outcome.row,
						category: "fee",
						external: `${first.payment.external}/fee`,
						day: deposit.day,
						label: `Processing fee · ${deposit.label}`.slice(0, 200),
						details: "",
						cents: fee,
						entryId: entries[from + i].id,
						ledgerId: deposit.id,
						ledgerBasis: "named" as const,
					})),
			);
		const tied = own.flatMap(({ deposit, items: members }) =>
			members.map((item) => ({
				id: item.payment.id,
				ledgerId: deposit.id,
				ledgerBasis: item.row.ledgerBasis ?? null,
				feeCents: item.fee,
			})),
		);
		created.tied = own.flatMap(({ items: members }) =>
			members.map(({ payment: { id, ledgerId, ledgerBasis, feeCents } }) => ({
				id,
				ledgerId,
				ledgerBasis,
				feeCents,
			})),
		);
		await retie(tx, gate, tied);
	}
	return {
		totals,
		rows: outcomes,
		blockers,
		warnings,
		write,
		financial: declared.length > 0,
		signature: fingerprint({
			groups: groups.map(({ deposit, fee, lines, items: members }) => ({
				deposit,
				fee,
				lines,
				payments: members.map((item) => [item.payment.id, item.fee]),
			})),
			chart,
			closed,
		}),
	};
}
