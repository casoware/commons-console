import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import catalog from "../../capabilities/catalog.json";
import pkg from "../../package.json";

test("enabled capabilities are complete, opt-in and include their requirements", () => {
	const enabled = catalog.referenceApplication.enabledCapabilities;
	expect([...enabled].sort()).toEqual([
		"audit-log",
		"authorization",
		"charts-visualization",
		"data-table",
		"email",
		"import-export",
		"jobs",
		"notifications",
		"observability",
		"realtime",
		"rich-text",
		"search",
		"stripe",
		"webhooks",
	]);
	for (const id of enabled) {
		const capability = catalog.capabilities.find((entry) => entry.id === id);
		expect(capability?.status).toBe("done");
		expect(capability?.defaultInstalled).toBe(false);
		expect(enabled).toEqual(expect.arrayContaining(capability?.requires ?? []));
	}
	expect(pkg.dependencies.nodemailer).toBeTruthy();
	// Nobody may be told to check a mailbox when the message was not handed
	// over. Better Auth hides a failed callback, so every one of them has to use
	// requireMail, and every caller withMail. The account lifecycle test covers
	// what happens when the hand-over fails.
	const auth = readFileSync("src/lib/auth.ts", "utf8");
	for (const callback of [
		"sendResetPassword",
		"sendMagicLink",
		"sendVerificationOTP",
		"sendOTP",
	])
		expect(auth.split(`async ${callback}(`)[1]?.split("await ")[1]).toMatch(
			/^requireMail\(/,
		);
	expect(auth).not.toMatch(/tryMail|queueMail|sendEmail|sendJob/);
	for (const path of [
		"src/lib/auth.ts",
		"src/features/account/confirm.server.ts",
		"scripts/provision-account.ts",
	])
		expect(readFileSync(path, "utf8")).toContain("await withMail(");
});

test("authorization is installed and enabled", () => {
	expect(catalog.referenceApplication.enabledCapabilities).toContain(
		"authorization",
	);
	expect(existsSync("src/integrations/authorization")).toBe(true);
});

test("the generic lifecycle matrix discovers completed and authored in-progress add-ons", () => {
	const result = spawnSync(process.execPath, ["scripts/add-ons.ts", "matrix"], {
		encoding: "utf8",
	});
	expect(result.status).toBe(0);
	expect(JSON.parse(result.stdout).sort()).toEqual(
		catalog.capabilities
			.filter(
				(capability) =>
					"tanstackAddOn" in capability &&
					capability.tanstackAddOn !== undefined &&
					(capability.status === "done" ||
						(capability.status === "in-progress" &&
							existsSync(capability.tanstackAddOn.cleanInstallFixture))),
			)
			.map(({ id }) => id)
			.sort(),
	);
});

// Explicit test/lifecycle execution only; no fixture runs on application import/startup.
test("generic lifecycle discovery verifies installed reference boundaries", () => {
	const result = spawnSync(
		process.execPath,
		["scripts/add-ons.ts", "verify-reference"],
		{ stdio: "inherit" },
	);
	expect(result.status).toBe(0);
}, 600000);
