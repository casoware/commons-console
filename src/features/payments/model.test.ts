import { expect, test } from "vitest";
import { bucket, configSchema, penalty, quote, summarize } from "./model";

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
test("no automatic penalty without a rule, past grace or beyond the cap", () => {
	const rule = {
		authority: "Adopted",
		dueDays: null,
		grace: 3,
		repeatDays: 30,
		base: "outstanding" as const,
		bps: 500,
		flat: null,
		cap: 50,
		accountId: crypto.randomUUID(),
		reminder: null,
		escalate: null,
	};
	expect(penalty(undefined, 4000, 800, 90, 0)).toBe(0);
	expect(penalty(rule, 4000, 800, 3, 0)).toBe(0);
	expect(penalty(rule, 4000, 800, 4, 0)).toBe(40);
	expect(penalty(rule, 4000, 800, 34, 40)).toBe(10);
	expect(penalty(rule, 4000, 800, 64, 50)).toBe(0);
	expect([0, 1, 30, 60, 90, 120].map(bucket)).toEqual([
		"Current",
		"1–29",
		"30–59",
		"60–89",
		"90–119",
		"120+",
	]);
});
