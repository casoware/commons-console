import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { expect, test } from "vitest";

// The image bundles each operator script on its own, outside the web build. A
// script that reaches `@tanstack/react-start`, for example through `#/lib/auth`,
// fails there with an unresolved "#tanstack-start-entry". This runs the bundle
// steps of the Dockerfile as they are written, into a temporary folder.
const root = resolve(import.meta.dirname, "..");
const steps = readFileSync(join(root, "Dockerfile"), "utf8")
	.replace(/\\\r?\n/g, " ")
	.split("\n")
	.filter((line) => line.startsWith("RUN ") && line.includes("bun build"))
	.map((line) => line.slice(4));
const scripts = (step: string) =>
	/for script in ([^;]+);/.exec(step)?.[1].trim().split(/\s+/) ?? [];

test("the Dockerfile still bundles the worker and the operator scripts", () => {
	expect(steps).toHaveLength(2);
	expect(steps.flatMap(scripts)).toEqual(
		expect.arrayContaining(["jobs-worker", "provision-account"]),
	);
	for (const step of steps) expect(step).toContain('".output/$script.mjs"');
});
test("the image holds every font that a PDF uses", () => {
	const used = /type PaperFont = ([^;]+);/.exec(
		readFileSync(join(root, "src/lib/pdf.server.ts"), "utf8"),
	)?.[1];
	const copied = /for weight in ([^;]+);/.exec(
		readFileSync(join(root, "Dockerfile"), "utf8"),
	)?.[1];
	expect(copied?.trim().split(/\s+/)).toEqual(
		[...(used ?? "").matchAll(/"([^"]+)"/g)].map(([, weight]) => weight),
	);
});
test.each(steps.map((step) => [scripts(step).join(", "), step]))(
	"bundles %s",
	(_, step) => {
		const out = mkdtempSync(join(tmpdir(), "bundles-"));
		try {
			const { status, stderr } = spawnSync(
				"sh",
				["-c", step.replaceAll('".output/', `"${out}/`)],
				{
					cwd: root,
					encoding: "utf8",
					env: {
						...process.env,
						PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH}`,
					},
				},
			);
			expect(status === 0 ? "" : stderr).toBe("");
		} finally {
			rmSync(out, { recursive: true, force: true });
		}
	},
	// About two seconds. A busy machine needs more than the default five.
	30_000,
);
