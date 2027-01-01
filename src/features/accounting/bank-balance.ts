type Part = { count: number; cents: number };

export type Comparison = {
	/** The day, in the association's time zone, of the bank's balance. */
	day: string;
	reportedAt: Date;
	bank: number;
	/** Null until the register has an opening balance. */
	register: number | null;
	/** From here on both sides are known. Null if everything before is settled. */
	since: string | null;
	/** Posted bank lines that the register did not hold on that day. */
	notInRegister: Part;
	/** Register entries that the bank had not shown by that day. */
	notAtBank: Part;
	pending: Part;
	/** Possible copies. They count for nothing until somebody decides. */
	undecided: number;
};

/**
 * What the bank reports against what the register says, in cents. Known lines
 * account for some of a difference, and the rest stays in the open.
 */
export function explain(comparison: Comparison) {
	const { bank, register, notInRegister, notAtBank, pending } = comparison;
	if (register === null) return null;
	const difference = bank - register;
	const rest = difference - notInRegister.cents + notAtBank.cents;
	// Some banks take pending lines off the balance they report, others do not.
	const pendingCounted =
		difference !== 0 && rest !== 0 && rest === pending.cents;
	return { difference, pendingCounted, rest: pendingCounted ? 0 : rest };
}
