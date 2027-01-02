import { and, eq, sql } from "drizzle-orm";
import { type Actor, can } from "#/features/access/access-sql.server";
import { bankAccounts } from "./finance-schema";
import { type LineInput, movingLines, type Quick } from "./journal";
import { postManual } from "./journal.server";
import { ledgerAccounts } from "./schema";
import { AccountingError, type LedgerTransaction as Tx } from "./setup.server";
import { plainAccount } from "./statement-lines.server";

const names = { fee: "Bank fee", interest: "Interest" };

/**
 * A bank fee, interest or a transfer, from an amount and a date. The same entry
 * as by hand: the journal checks the right to post, the period and the balance
 * of every fund.
 */
export async function postQuick(tx: Tx, actor: Actor, input: Quick) {
	const allowed = sql<boolean>`${can(actor, "accounting.view")} and ${can(actor, "accounting.post")}`;
	const bank = async (id: string) => {
		const [row] = await tx
			.select({ accountId: bankAccounts.accountId, name: ledgerAccounts.name })
			.from(bankAccounts)
			.innerJoin(ledgerAccounts, eq(ledgerAccounts.id, bankAccounts.accountId))
			.where(and(allowed, eq(bankAccounts.id, id)));
		if (!row)
			throw new AccountingError(
				"Choose a bank account. Posting needs the right to record entries.",
			);
		return row;
	};
	const { kind, cents, requestId, accountingDate } = input;
	let reference: string;
	let lines: LineInput[];
	if (kind === "transfer") {
		const [from, to] = [
			await bank(input.from.bankId),
			await bank(input.to.bankId),
		];
		const same = input.from.bankId === input.to.bankId;
		if (same && input.from.fundId === input.to.fundId)
			throw new AccountingError(
				"Choose another bank account or another fund to move the money to.",
			);
		lines = movingLines(
			{ accountId: from.accountId, fundId: input.from.fundId },
			{ accountId: to.accountId, fundId: input.to.fundId },
			cents,
		);
		reference = same
			? `Transfer between funds in ${from.name}`
			: `Transfer from ${from.name} to ${to.name}`;
	} else {
		const { accountId } = await bank(input.bankId);
		const account = await plainAccount(tx, allowed, input.accountId);
		if (account?.kind !== (kind === "fee" ? "expense" : "income"))
			throw new AccountingError(
				`Choose an active ${kind === "fee" ? "expense" : "income"} account.`,
			);
		const { fundId } = input;
		const [debit, credit] =
			kind === "fee"
				? [input.accountId, accountId]
				: [accountId, input.accountId];
		lines = [
			{ fundId, accountId: debit, side: "debit", cents },
			{ fundId, accountId: credit, side: "credit", cents },
		];
		reference = names[kind];
	}
	return postManual(tx, actor, {
		requestId,
		kind,
		currency: "USD",
		accountingDate,
		reference: reference.slice(0, 120),
		lines,
	});
}
