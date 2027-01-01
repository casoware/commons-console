import pg from "pg";
import { afterEach, expect, it, vi } from "vitest";
import type { Options } from "./history-model";
import type { Layout } from "./input";
import { associations } from "./testing";

const association = associations();
afterEach(() => vi.restoreAllMocks());

const homes = 100,
	rows = 700;
const street = (n: number) => `${n + 1} Maple Hollow Lane`;
const members = [
	"Address,Name,Since",
	...Array.from(
		{ length: homes },
		(_, n) => `${street(n)},Owner ${n + 1},2015-01-01`,
	),
].join("\n");
const roster: Layout = {
	sheet: 0,
	header: 0,
	end: homes + 1,
	sequence: { prefix: "", start: 1 },
	mapping: { street: 0, name: 1, starts: 2 },
};
const charges = [
	"Number,Address,Date,Due,Amount",
	...Array.from({ length: rows }, (_, n) => {
		const month = String((n % 12) + 1).padStart(2, "0");
		return `${n + 1},${street(n % homes)},2025-${month}-01,2025-${month}-28,${100 + n}.25`;
	}),
].join("\n");
const fixed = (otherwise: string) => ({
	parts: [],
	join: " " as const,
	otherwise,
});

// Counted, not timed: a query for each row is what made a large import slow.
it("rehearses 700 charges with a fixed number of statements", async () => {
	await association(async (kit) => {
		await kit.chart();
		await kit.addRoster(members, roster);
		const options: Options = {
			sourceId: await kit.stage(charges),
			agreement: "Board minutes",
			strategy: "full",
			cutover: "2025-12-31",
			plan: {
				type: "records",
				sheet: 0,
				header: 0,
				billed: true,
				mapping: {
					category: fixed("invoice"),
					id: 0,
					street: 1,
					date: 2,
					due: 3,
					amount: 4,
					fund: fixed("OP"),
					credit: fixed("4000"),
				},
			},
		};
		const sent = vi.spyOn(pg.Client.prototype, "query");
		const result = await kit.rehearse(options);
		expect(result.blockers).toEqual([]);
		expect(result.created?.invoices).toBe(rows);
		expect(sent.mock.calls.length).toBeLessThan(60);
	});
});
