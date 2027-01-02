import { expect, it } from "vitest";
import { db } from ".";

it("compiles no query just in time", async () => {
	const { rows } = await db.$client.query("show jit");
	expect(rows).toEqual([{ jit: "off" }]);
});
