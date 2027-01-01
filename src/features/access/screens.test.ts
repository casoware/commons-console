import { expect, it } from "vitest";
import { screenRefusal } from "./screens";

it("names the right a screen is missing", () => {
	expect(screenRefusal("/app/vendors", ["accounting.view"])).toContain(
		"This needs the right “See vendors”.",
	);
	expect(screenRefusal("/app/migration", ["migration.manage"])).toContain(
		"“See homes, people and ownership”",
	);
	for (const held of ["vendors.view", "access.manage"])
		expect(screenRefusal("/app/vendors", [held])).toBe(null);
	// Open to every account, or decided by something else than a right.
	for (const path of ["/app", "/app/forms", "/app/matters"])
		expect(screenRefusal(path, [])).toBe(null);
});
