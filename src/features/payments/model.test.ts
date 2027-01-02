import { expect, test } from "vitest";
import {
	bucket,
	collectionsRule,
	configSchema,
	lateCycles,
	penalty,
	quote,
	summarize,
} from "./model";

test("recovery needs current authority and a verified price and is capped separately from cost", () => {
	const settings = {
		card: true,
		us_bank_account: true,
		autopay: null,
		cardRecovery: null,
		bankRecovery: null,
	};
	const day = "2026-06-01";
	expect(quote(settings, "card", 500, day).fee).toBe(0);
	const recovery = {
		authority: "Resolution",
		pricing: "Rate sheet",
		flat: 10,
		bps: 100,
		cap: 22,
		through: day,
		accountId: crypto.randomUUID(),
	};
	expect(
		configSchema.safeParse({
			...settings,
			bankRecovery: { ...recovery, pricing: "" },
		}).success,
	).toBe(false);
	const enabled = { ...settings, bankRecovery: recovery };
	expect(quote(enabled, "us_bank_account", 150, day).gross).toBe(162);
	expect(quote(enabled, "us_bank_account", 1550, day).gross).toBe(1572);
	expect(quote(enabled, "us_bank_account", 150, "2026-06-02").fee).toBe(0);
	const part = {
		id: "a",
		amount: 162,
		fee: 8,
		net: 154,
		source: "source",
		type: "charge",
	};
	expect(summarize([part])).toEqual({ gross: 162, fee: 8, net: 154 });
	expect(() => summarize([part, part])).toThrow();
	expect(() => summarize([{ ...part, net: 153 }])).toThrow();
});
test("a late charge needs a rule, its grace to end and room under the maximum", () => {
	const rule = {
		from: "2026-01-01",
		dueDays: null,
		grace: 3,
		monthly: false,
		repeatDays: null,
		imported: false,
		base: "outstanding" as const,
		bps: 500,
		flat: null,
		cap: 50,
		accountId: crypto.randomUUID(),
		reminder: null,
		escalate: null,
	};
	expect(penalty(undefined, 4000, 800, 0)).toBe(0);
	expect(penalty({ ...rule, accountId: null }, 4000, 800, 0)).toBe(0);
	expect(penalty(rule, 4000, 800, 0)).toBe(40);
	expect(penalty(rule, 4000, 800, 40)).toBe(10);
	expect(penalty(rule, 4000, 800, 50)).toBe(0);
	expect(penalty({ ...rule, cap: null }, 4000, 800, 50)).toBe(40);
	// Neither a cap nor a note is asked for. Two ways to repeat are refused.
	expect(collectionsRule.safeParse({ ...rule, cap: null }).success).toBe(true);
	expect(
		collectionsRule.safeParse({ ...rule, monthly: true, repeatDays: 30 })
			.success,
	).toBe(false);
	const part = {
		dueOn: "2026-01-28",
		cents: 4000,
		paid: [
			{ day: "2026-01-31", cents: 1000 },
			{ day: "2026-03-01", cents: 3000 },
		],
	};
	const days = (values: object, until: string) =>
		lateCycles(part, { ...rule, ...values }, until).map((at) => [
			at.cycle,
			at.day,
			at.open,
		]);
	expect(days({}, "2026-01-31")).toEqual([]);
	expect(days({}, "2026-05-01")).toEqual([[0, "2026-02-01", 3000]]);
	// The payment of March 1 comes too late for that day, and ends it there.
	expect(days({ monthly: true }, "2026-05-01")).toEqual([
		[0, "2026-02-01", 3000],
		[1, "2026-03-01", 3000],
	]);
	expect(days({ repeatDays: 10 }, "2026-02-20")).toEqual([
		[0, "2026-02-01", 3000],
		[1, "2026-02-11", 3000],
	]);
	expect([0, 1, 30, 60, 90, 120].map(bucket)).toEqual([
		"Current",
		"1–29",
		"30–59",
		"60–89",
		"90–119",
		"120+",
	]);
});
