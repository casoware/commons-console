import { readdir, readFile } from "node:fs/promises";
import { expect, it } from "vitest";

// People know their community, not the product it runs on. Mail takes its name
// from `mailName`. These files may say the product name, for the reason given.
// A file that writes mail does not belong here.
const allowed: Record<string, number> = {
	// The public default of a build setting.
	"src/env.ts": 1,
	// Shown on screen until somebody enters a name.
	"src/routes/__root.tsx": 1,
	"src/routes/app.tsx": 1,
	"src/features/site/shell.tsx": 1,
	// Told to the operator of the server.
	"src/features/access/restore.server.ts": 1,
	// The maker of a calendar file, for the calendar program.
	"src/features/meetings/packet.server.ts": 1,
	// The label in an authenticator app.
	"src/lib/auth.ts": 2,
};

it("names the product only where no message is written", async () => {
	const found: Record<string, number> = {};
	for (const root of ["src", "server"])
		for (const entry of await readdir(root, { recursive: true })) {
			const path = `${root}/${entry.replaceAll("\\", "/")}`;
			if (!/\.tsx?$/.test(path) || /\.(test|fixture)\.tsx?$/.test(path))
				continue;
			const count =
				(await readFile(path, "utf8")).match(/Commons\s+Console/gi)?.length ??
				0;
			if (count) found[path] = count;
		}
	expect(found).toEqual(allowed);
});
