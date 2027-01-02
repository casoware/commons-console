import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { associations } from "../migration/testing";
import type { Quick } from "./journal";
import { postQuick } from "./quick.server";
import { changeSchema, type SetupChange } from "./setup";
import { changeSetup } from "./setup.server";
import { starterAccounts, starterFunds } from "./starter";

const association = associations();
const day = "2025-06-02";
const row = (one: object) => ({ active: true, ...one });

it("starts with the standard chart, and posts a fee, interest and a transfer that balance by fund", () =>
	association(async ({ db, a, operator }) => {
		const setUp = (input: object, actor = a) =>
			changeSetup(actor, changeSchema.parse(input) as SetupChange, db);
		const chart = {
			operation: "chart",
			accounts: starterAccounts.map(row),
			funds: starterFunds.map(row),
		};
		const viewer = await operator(["accounting.view"]);
		await expect(setUp(chart, viewer)).rejects.toThrow(/access/);
		await setUp(chart);
		const accounts = await db.select().from(s.ledgerAccounts);
		const account = (code: string) => {
			const found = accounts.find((one) => one.code === code);
			if (!found) throw new Error(code);
			return found;
		};
		const funds = await db.select().from(s.funds).orderBy(s.funds.code);
		const [operating, reserve] = funds.map((fund) => fund.id);
		const banks = await db.select().from(s.bankAccounts);
		const bank = (code: string) =>
			banks.find((one) => one.accountId === account(code).id)?.id ?? "";
		expect(banks).toHaveLength(2);

		// All the rows or none, and two rows can trade their codes.
		const known = (code: string, as: string, revision = 1) => {
			const { id, kind, name } = account(code);
			return row({ code: as, name, kind, record: { id, revision } });
		};
		const swap = (revision: number) =>
			setUp({
				operation: "chart",
				funds: [],
				accounts: [known("5100", "5150"), known("5150", "5100", revision)],
			});
		await expect(swap(7)).rejects.toThrow();
		expect(await db.select().from(s.ledgerAccounts)).toEqual(accounts);
		await swap(1);

		const maps = funds.map((fund) => ({
			fundId: fund.id,
			purpose: "balance",
			accountId: account("3000").id,
			revision: 0,
		}));
		await expect(
			setUp({
				operation: "map",
				maps: [maps[0], { ...maps[1], accountId: account("1000").id }],
			}),
		).rejects.toThrow(/type/);
		expect(await db.select().from(s.postingMappings)).toHaveLength(0);
		await setUp({ operation: "map", maps });

		const post = (input: Quick, actor = a) =>
			db.transaction((tx) => postQuick(tx, actor, input));
		const base = () => ({
			requestId: randomUUID(),
			accountingDate: day,
			cents: 1250,
		});
		const fee: Quick = {
			...base(),
			kind: "fee",
			bankId: bank("1000"),
			fundId: operating,
			accountId: account("5650").id,
		};
		await expect(post(fee, viewer)).rejects.toThrow(/right to record/);
		await expect(
			post({ ...fee, accountId: account("4200").id }),
		).rejects.toThrow(/expense account/);
		expect(await db.select().from(s.journalEntries)).toHaveLength(0);
		await post(fee);
		// The same request again is the same entry.
		await post(fee);
		await post({
			...base(),
			kind: "interest",
			bankId: bank("1050"),
			fundId: reserve,
			accountId: account("4200").id,
		});
		const from = { bankId: bank("1000"), fundId: operating };
		await expect(
			post({ ...base(), kind: "transfer", from, to: from }),
		).rejects.toThrow(/another/);
		await post({
			...base(),
			kind: "transfer",
			from,
			to: { bankId: bank("1050"), fundId: reserve },
		});
		await post({
			...base(),
			kind: "transfer",
			from,
			to: { ...from, fundId: reserve },
		});
		expect(await db.select().from(s.journalEntries)).toHaveLength(4);
		const { rows } = await db.execute<{ fund: string; off: string }>(sql`
 select fund_id as fund,sum(case when side='debit' then cents else -cents end)::text as off
 from journal_line group by entry_id,fund_id`);
		expect(rows.every(({ off }) => off === "0")).toBe(true);
		const held = async (code: string) =>
			(
				await db
					.select()
					.from(s.journalLines)
					.where(eq(s.journalLines.accountId, account(code).id))
			).reduce(
				(n, { side, cents }) => n + (side === "debit" ? cents : -cents),
				0,
			);
		expect([await held("1000"), await held("1050")]).toEqual([-2500, 2500]);
	}));
