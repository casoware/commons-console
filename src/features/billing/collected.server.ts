import { and, inArray, isNull, type SQL, sql } from "drizzle-orm";
import type { Range } from "../reports/periods";
import type { balances, Tx } from "./context.server";
import { total } from "./model";
import { allocations, receipts } from "./schema";

/**
 * One amount that an owner was asked for: an installment, from the day of its
 * invoice, or a late charge, from its own day.
 */
export type Billed = {
	on: string;
	dueOn: string;
	cents: number;
	remaining: number;
	// Written off or credited. It is not owed any more, and nobody paid it.
	given: number;
};
/** What was billed on these invoices, which the caller may see. */
export async function billedOn(
	tx: Pick<Tx, "select">,
	allowed: SQL<boolean>,
	bills: Awaited<ReturnType<typeof balances>>,
): Promise<Billed[]> {
	const gifts = await tx
		.select({
			invoiceId: allocations.invoiceId,
			position: allocations.position,
			cents: sql<string>`sum(${allocations.cents})::text`,
		})
		.from(allocations)
		.innerJoin(receipts, sql`${receipts.id}=${allocations.receiptId}`)
		.where(
			and(
				allowed,
				isNull(receipts.reversalId),
				inArray(receipts.kind, ["writeoff", "credit", "adjustment"]),
			),
		)
		.groupBy(allocations.invoiceId, allocations.position);
	const given = new Map(
		gifts.map((row) => [`${row.invoiceId}/${row.position}`, Number(row.cents)]),
	);
	return bills.flatMap((bill) =>
		bill.parts.map(({ position, dueOn, late, cents, remaining }) => ({
			on: late ? dueOn : bill.issueDate,
			dueOn,
			cents,
			remaining,
			given: given.get(`${bill.id}/${position}`) ?? 0,
		})),
	);
}
/** How much of what was billed in a period has come in, as of a day. */
export function collectedOf(rows: Billed[], { from, to }: Range, day: string) {
	const here = rows.filter((row) => row.on >= from && row.on <= to);
	const sum = (of: (row: Billed) => number) => total(here.map(of));
	const billed = sum((row) => row.cents);
	const waived = sum((row) => row.given);
	const pastDue = sum((row) => (row.dueOn < day ? row.remaining : 0));
	const notDue = sum((row) => (row.dueOn < day ? 0 : row.remaining));
	return {
		billed,
		waived,
		pastDue,
		notDue,
		collected: billed - waived - pastDue - notDue,
	};
}
