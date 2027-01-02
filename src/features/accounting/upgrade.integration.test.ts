import { expect, it } from "vitest";
import { associations } from "../migration/testing";

const earlier = associations("_accounting_workspace");
type Kit = Parameters<Parameters<typeof earlier>[0]>[0];
const period = ({ pool }: Kit, from: string, to: string) =>
	pool.query(
		"insert into fiscal_period(starts_on,ends_on,year_end) values ($1,$2,'2025-12-31')",
		[from, to],
	);

it("keeps the periods made by hand and takes the calendar year where none was set", () =>
	earlier(async (kit) => {
		await kit.pool.query(
			"update association set fiscal_end_month=null,fiscal_end_day=null",
		);
		await period(kit, "2025-01-01", "2025-06-30");
		await period(kit, "2025-07-01", "2025-12-31");
		const held = () =>
			kit.pool
				.query("select * from fiscal_period order by starts_on")
				.then(({ rows }) => rows);
		const before = await held();
		await kit.upgrade();
		expect(await held()).toEqual(before);
		const { rows } = await kit.pool.query(
			"select fiscal_end_month as month,fiscal_end_day as day from association",
		);
		expect(rows).toEqual([{ month: 12, day: 31 }]);
		await expect(period(kit, "2025-12-31", "2025-12-31")).rejects.toThrow(
			/fiscal_period_disjoint/,
		);
	}));
