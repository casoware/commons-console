import { z } from "zod";
import type { readFinance } from "./finance.server";
import type { getJournal } from "./journal.functions";
import type { getSetup } from "./setup.functions";

export type Setup = Awaited<ReturnType<typeof getSetup>>;
export type Records = Awaited<ReturnType<typeof getJournal>>["entries"];
export type Finance = Awaited<ReturnType<typeof readFinance>>;
const id = z.uuid();
const date = z.iso.date().refine((value) => !value.startsWith("0000"));
const revision = z.int().nonnegative();
const budget = { fundId: id, yearEnd: date };

const reason = z.string().trim().min(1).max(240);
const text = z.string().trim().max(160).optional();
export const lineChange = z.discriminatedUnion("action", [
	// Enter a line by hand when a statement has no file to import.
	z.strictObject({
		action: z.literal("line"),
		bankId: id,
		occurredOn: date,
		cents: z.int().refine((n) => n !== 0),
		description: z.string().trim().min(1).max(300),
	}),
	// Decide a possible duplicate. Merging keeps the earlier record unless the
	// new one is chosen.
	z.strictObject({
		action: z.literal("resolve"),
		transactionId: id,
		resolution: z.enum(["distinct", "duplicate", "advance"]),
		keep: z.literal("this").optional(),
	}),
	// Set lines aside: a copy of another line, or not ours.
	z.strictObject({
		action: z.literal("dismiss"),
		transactionIds: z.array(id).min(1).max(2000),
		duplicateOf: id.optional(),
		reason,
	}),
	z.strictObject({ action: z.literal("restore"), transactionId: id }),
	// A line that could not be imported has been looked at.
	z.strictObject({ action: z.literal("review"), exceptionId: id }),
	z.strictObject({
		action: z.literal("match"),
		transactionId: id,
		lineIds: z.array(id).min(1).max(500),
		// What a processor kept: the entries come to this much more than the bank
		// received. Posts the expense.
		feeCents: z.int().positive().optional(),
	}),
	z.strictObject({ action: z.literal("unmatch"), transactionId: id }),
	// The same for several lines. All or none.
	z.strictObject({
		action: z.literal("undo"),
		transactionIds: z.array(id).min(1).max(1000),
	}),
	// Keep the check number that only the wording of these lines says.
	z.strictObject({
		action: z.literal("numbers"),
		transactionIds: z.array(id).min(1).max(2000),
		undo: z.literal(true).optional(),
	}),
	// The same for several lines, each with the one entry that fits. All or none.
	z.strictObject({
		action: z.literal("accept"),
		items: z
			.array(
				z.strictObject({
					transactionId: id,
					lineIds: z.array(id).min(1).max(20),
				}),
			)
			.min(1)
			.max(1000),
	}),
	// Post the entry that explains a bank line nobody has recorded yet.
	z.strictObject({
		action: z.literal("record"),
		transactionId: id,
		fundId: id,
		memo: text,
		separate: z.boolean().optional(),
		entry: z.discriminatedUnion("kind", [
			z.strictObject({
				kind: z.enum(["fee", "interest", "other"]),
				accountId: id,
			}),
			z.strictObject({
				kind: z.literal("transfer"),
				bankId: id,
				fundId: id,
				transactionId: id.optional(),
			}),
			// One line that pays for several things. Every part goes the way of the
			// line, and together they are the line.
			z.strictObject({
				kind: z.literal("split"),
				parts: z
					.array(
						z.strictObject({
							accountId: id,
							fundId: id,
							cents: z.int().positive(),
							memo: text,
						}),
					)
					.min(2)
					.max(40),
			}),
		]),
	}),
]);
export type LineChange = z.infer<typeof lineChange>;

// What tells a register apart in a bank feed or on a statement.
const identity = {
	institution: z.string().trim().min(1).max(120).nullable(),
	lastDigits: z
		.string()
		.regex(/^\d{3,4}$/)
		.nullable(),
};
export const financeChange = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("bank"),
		accountId: id,
		kind: z.enum(["checking", "savings"]),
		zeroOpeningOn: date.optional(),
		...identity,
	}),
	z.strictObject({ action: z.literal("identify"), bankId: id, ...identity }),
	z.strictObject({
		action: z.literal("clear"),
		lineId: id,
		revision,
		clearedOn: date.nullable(),
	}),
	// Amounts of one budget, all or none of them.
	z.strictObject({
		action: z.literal("budgets"),
		...budget,
		lines: z
			.array(
				z.strictObject({
					accountId: id,
					cents: z.int().nonnegative(),
					revision,
				}),
			)
			.min(1)
			.max(500),
		reason: z.string().trim().min(1).max(300),
	}),
	z.strictObject({ action: z.literal("copy"), ...budget }),
	// What lines of a wording are: to suggest it, or to record it right away.
	z.strictObject({
		action: z.literal("rule"),
		bankId: id.nullable(),
		wording: z.string().trim().min(3).max(200),
		direction: z.enum(["in", "out"]),
		accountId: id,
		fundId: id,
		automatic: z.boolean(),
	}),
	z.strictObject({
		action: z.literal("let-rule"),
		ruleId: id,
		automatic: z.boolean(),
	}),
	z.strictObject({ action: z.literal("unrule"), ruleId: id }),
	// Whether the application matches what is clear by itself.
	z.strictObject({ action: z.literal("matching"), active: z.boolean() }),
]);
export type FinanceChange = z.infer<typeof financeChange>;
export const accountingChange = z.union([financeChange, lineChange]);
export type AccountingChange = z.infer<typeof accountingChange>;

export function priorYear(yearEnd: string) {
	return (
		(Number(yearEnd.slice(0, 4)) - 1).toString().padStart(4, "0") +
		yearEnd.slice(4)
	);
}

export function register(
	entries: Records,
	bank: Finance["banks"][number],
	fundId: string,
) {
	const rows = entries
		.slice()
		.reverse()
		.flatMap((entry) =>
			entry.lines
				.filter(
					(line) =>
						line.accountId === bank.accountId &&
						(!fundId || line.fundId === fundId),
				)
				.map((line) => ({ entry, line })),
		);
	rows.sort(
		(a, b) =>
			a.entry.accountingDate.localeCompare(b.entry.accountingDate) ||
			Number(b.entry.kind === "opening") - Number(a.entry.kind === "opening"),
	);
	let running = 0n;
	const openingOn =
		bank.zeroOpeningOn ??
		rows.find((row) => row.entry.kind === "opening" && !row.entry.reversedBy)
			?.entry.accountingDate;
	const activity = rows.map(({ entry, line }) => {
		const change = BigInt(line.cents) * (line.side === "debit" ? 1n : -1n);
		const known = openingOn && entry.accountingDate >= openingOn;
		if (known) running += change;
		return { entry, line, change, balance: known ? running : null };
	});
	return { openingOn, activity, balance: openingOn ? running : null };
}

export function annualActivity(
	entries: Records,
	setup: Setup,
	yearEnd: string,
	fundId: string,
) {
	const previous = priorYear(yearEnd);
	const kinds = new Map(setup.accounts.map((a) => [a.id, a.kind]));
	const recordTypes = new Map(entries.map((entry) => [entry.id, entry.kind]));
	const actuals = new Map<string, bigint>();
	let opening = 0n,
		spending = 0n,
		contributions = 0n,
		transfers = 0n,
		adjustments = 0n,
		closing = 0n,
		hasOpening = false;
	for (const entry of entries) {
		if (entry.accountingDate > yearEnd) continue;
		const type = entry.reversalOf
			? recordTypes.get(entry.reversalOf)
			: entry.kind;
		for (const line of entry.lines) {
			if (line.fundId !== fundId) continue;
			const kind = kinds.get(line.accountId);
			const amount = BigInt(line.cents) * (line.side === "debit" ? 1n : -1n);
			if (kind === "asset" || kind === "liability") closing += amount;
			if (entry.accountingDate <= previous || type === "opening") {
				if (kind === "asset" || kind === "liability") opening += amount;
				if (type === "opening") hasOpening = true;
				continue;
			}
			if (entry.moves) {
				if (kind === "asset" || kind === "liability") transfers += amount;
				continue;
			}
			if (kind === "equity") {
				adjustments -= amount;
				continue;
			}
			if (kind !== "income" && kind !== "expense") continue;
			if (kind === "income") contributions -= amount;
			else spending += amount;
			actuals.set(
				line.accountId,
				(actuals.get(line.accountId) ?? 0n) +
					(kind === "income" ? -amount : amount),
			);
		}
	}
	return {
		actuals,
		opening,
		spending,
		contributions,
		transfers,
		adjustments,
		closing,
		hasOpening,
	};
}
