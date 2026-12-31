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

export const financeChange = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("bank"),
		accountId: id,
		kind: z.enum(["checking", "savings"]),
		zeroOpeningOn: date.optional(),
	}),
	z.strictObject({
		action: z.literal("clear"),
		lineId: id,
		revision,
		clearedOn: date.nullable(),
	}),
	z.strictObject({
		action: z.literal("budget"),
		...budget,
		accountId: id,
		cents: z.int().nonnegative(),
		revision,
		reason: z.string().trim().min(1).max(300),
	}),
	z.strictObject({ action: z.literal("copy"), ...budget }),
	z.strictObject({
		action: z.literal("resolve"),
		transactionId: id,
		resolution: z.enum(["distinct", "duplicate", "advance"]),
	}),
]);
export type FinanceChange = z.infer<typeof financeChange>;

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
		rows.find((row) => row.entry.kind === "opening")?.entry.accountingDate;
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
			if (type === "transfer") {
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
