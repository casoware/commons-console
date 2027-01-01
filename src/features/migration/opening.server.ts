import { and, asc, eq, lte, sql } from "drizzle-orm";
import {
	association,
	journalEntries,
	journalLines,
	ledgerAccounts,
	migrationOpening as openings,
	type migrationRuns as runs,
} from "#/db/schema";
import type { Actor } from "../access/access-sql.server";
import { formatAmount } from "../accounting/journal";
import type { Tx } from "../billing/context.server";
import { permission } from "./batch.server";
import { audit, author, check } from "./files.server";
import type { HistoryAction, Options } from "./history-model";

type Run = typeof runs.$inferSelect;
export type Basis = Required<Pick<Options, "strategy" | "cutover">>;
// Batches with money must agree on one cutover and one strategy, or a payment
// could be both posted and already part of an opening balance. Homes, people,
// vendors and documents carry no balance, so they fix nothing.
export const settles = (run: Pick<Run, "options" | "totals">) =>
	run.options.plan.type === "records" &&
	["invoice", "credit", "opening", "journal", "payment"].some(
		(kind) => run.totals.counts[kind],
	);

export async function declared(tx: Pick<Tx, "select">, gate = sql`true`) {
	const [row] = await tx.select().from(openings).where(gate);
	return row ?? null;
}

// Balances by fund and account through the cutover. Debits are positive.
export async function balancesAt(
	tx: Pick<Tx, "select">,
	a: Actor,
	cutover: string,
) {
	const gate = permission(a, ["accounting.view"]);
	const cents = sql<string>`sum(case when ${journalLines.side}='debit' then ${journalLines.cents} else -${journalLines.cents} end)::text`;
	return tx
		.select({
			fund: journalLines.fundCode,
			account: journalLines.accountCode,
			name: ledgerAccounts.name,
			kind: ledgerAccounts.kind,
			cents,
		})
		.from(journalLines)
		.innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
		.innerJoin(ledgerAccounts, eq(ledgerAccounts.id, journalLines.accountId))
		.where(and(gate, lte(journalEntries.accountingDate, cutover)))
		.groupBy(
			journalLines.fundCode,
			journalLines.accountCode,
			ledgerAccounts.name,
			ledgerAccounts.kind,
		)
		.having(sql`${cents}<>'0'`)
		.orderBy(asc(journalLines.fundCode), asc(journalLines.accountCode));
}

export async function declare(
	tx: Tx,
	a: Actor,
	input: Extract<HistoryAction, { kind: "declare" }>,
	today: string,
	history: Run[],
) {
	const gate = permission(a, ["accounting.view", "accounting.post"]);
	const [grant] = await tx
		.select({ ok: association.singleton })
		.from(association)
		.where(gate);
	check(grant, "You need accounting access to declare the opening complete.");
	check(!(await declared(tx, gate)), "The opening is already declared.");
	const { strategy, cutover, agreement } = input;
	check(cutover <= today, "Cutover must not be in the future.");
	check(
		history
			.filter(settles)
			.every(
				(r) => r.options.strategy === strategy && r.options.cutover === cutover,
			),
		"Use the cutover and strategy of the batches already applied.",
	);
	const posted = await balancesAt(tx, a, cutover);
	for (const fund of new Set(posted.map((r) => r.fund)))
		check(
			posted
				.filter((r) => r.fund === fund)
				.reduce((sum, r) => sum + BigInt(r.cents), 0n) === 0n,
			`Fund ${fund} does not balance.`,
		);
	const id = (r: { fund: string; account: string }) => `${r.fund} ${r.account}`;
	const expected = new Map(input.lines.map((r) => [id(r), BigInt(r.cents)]));
	// Opening equity is the offset of every other balance, so it is not asked for.
	const asked = posted.filter(
		(r) => strategy === "full" || r.kind !== "equity",
	);
	const wrong = asked.flatMap((r) => {
		const value = expected.get(id(r));
		return value === BigInt(r.cents)
			? []
			: [
					`Fund ${r.fund}, ${r.account} ${r.name}: the ledger has ${formatAmount(BigInt(r.cents))}, you entered ${value === undefined ? "nothing" : formatAmount(value)}.`,
				];
	});
	check(
		!wrong.length && expected.size === asked.length,
		wrong.join(" ") || "The balances changed. Enter them again.",
	);
	await tx.insert(openings).values({
		...author(a),
		strategy,
		cutover,
		agreement,
		controls: input.lines,
	});
	await audit(tx, a, "migration_opening", cutover, "declare");
}
