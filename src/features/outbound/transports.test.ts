import { readdir, readFile } from "node:fs/promises";
import { posix } from "node:path";
import { expect, it } from "vitest";

// Mail leaves the application through two functions, and both ask the gate in
// gate.server.ts first. This test fails when other code could open a mail
// connection. Send through getApplicationEmail() or the mailbox sender instead
// of adding a file here.
const sources = async () => {
	const files: [string, string][] = [];
	for (const root of ["src", "server", "scripts"])
		for (const entry of await readdir(root, { recursive: true }).catch(
			() => [],
		)) {
			const path = `${root}/${entry.replaceAll("\\", "/")}`;
			if (/\.(ts|tsx|mts|mjs|js)$/.test(path) && !/\.test\.tsx?$/.test(path))
				files.push([path, await readFile(path, "utf8")]);
		}
	return files;
};
// Static, dynamic and re-exporting imports, without those of types alone.
const imports = (text: string) =>
	[
		...text.matchAll(
			/(?:(?:import|export)\s+(?!type\b)(?:[^;'"]*?\sfrom\s*)?|import\s*\(\s*|require\s*\(\s*)["']([^"']+)["']/g,
		),
	].map((match) => match[1]);
const using = async (module: RegExp) =>
	(await sources())
		.filter(([path, text]) =>
			imports(text).some((name) =>
				module.test(
					name.startsWith(".")
						? posix.join(posix.dirname(path), name)
						: name.replace(/^#\//, "src/"),
				),
			),
		)
		.map(([path]) => path)
		.sort();

it("finds every way to import a module", () => {
	for (const text of [
		'import mail from "nodemailer";',
		'import mail, {\n\ttype X,\n} from "nodemailer";',
		'import "nodemailer";',
		'const m = await import("nodemailer");',
		'const m = await import(\n\t"nodemailer"\n);',
		'export { createTransport } from "nodemailer";',
		'const m = require("nodemailer");',
	])
		expect(imports(text)).toEqual(["nodemailer"]);
	expect(imports('import type { X } from "nodemailer";')).toEqual([]);
});

it("reaches mail libraries only from the two gated senders", async () => {
	expect(await using(/^nodemailer(\/(?!lib\/mail-composer)|$)/)).toEqual([
		"src/features/mail/smtp.server.ts",
	]);
	// Two more files take the configuration check and the error from the package.
	// Only the sender may name the function that opens a connection.
	const email = "src/integrations/email";
	expect(await using(/^@[^/]+\/smtp-email/)).toEqual([
		`${email}/config.server.ts`,
		`${email}/email.server.ts`,
		`${email}/errors.server.ts`,
	]);
	for (const name of ["config", "errors"])
		expect(await readFile(`${email}/${name}.server.ts`, "utf8")).not.toMatch(
			/createEmail|\*\s*(as|from)|(import|require)\s*\(/,
		);
	// The library behind the account mail server. The scripts are operator and
	// development tools that send one test message to an address in their own
	// settings. They are no part of the running application.
	expect(
		await using(/^src\/integrations\/email\/email\.server(\.ts)?$/),
	).toEqual([
		"scripts/email-check.ts",
		"scripts/email-compat.ts",
		"scripts/email-smoke.ts",
		"src/lib/email.server.ts",
	]);
	// A new mail dependency needs the gate in front of it, and then a line here.
	const { dependencies } = JSON.parse(await readFile("package.json", "utf8"));
	expect(
		Object.keys(dependencies)
			.map((name) => name.split("/").at(-1) ?? name)
			.filter((name) =>
				/mail|smtp|sendgrid|postmark|resend|mailgun|client-ses/i.test(name),
			),
	).toEqual(["smtp-email", "mailparser", "nodemailer"]);
});

it("keeps the connection inside the gated senders", async () => {
	const all = new Map(await sources());
	const sending = [...all]
		.filter(([, text]) => /\.sendMail\(|createTransport\(/.test(text))
		.map(([path]) => path);
	expect(sending).toEqual(["src/features/mail/smtp.server.ts"]);
	// The transport itself is not exported, so only the two checked functions are.
	const mailbox = all.get("src/features/mail/smtp.server.ts") ?? "";
	expect(
		[...mailbox.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map(
			(match) => match[1],
		),
	).toEqual(["verifySmtp", "sendSmtp"]);
	for (const path of [
		"src/features/mail/smtp.server.ts",
		"src/lib/email.server.ts",
	]) {
		const text = all.get(path) ?? "";
		expect(text).toContain("await admit(");
		expect(text.indexOf("await admit(")).toBeLessThan(
			text.search(/\.sendMail\(|return email\.sendEmail\(/),
		);
	}
});
