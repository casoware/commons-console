import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { addressOf, filePath, pathOf, placeOfReference, places } from "./kinds";

// No address names a record by its internal identifier. Only messages that the
// application sent before records had references do, and these two links in them
// keep working.
const inSentMail = ["/app/inbox threadId", "/app/matters matter"];
// The link in a sign-in message carries the address it went to and the code that
// works once and for a few minutes, so that one click signs in. Neither names a
// record. The page takes both out of the address bar as soon as it has read them.
const inSignInLink = ["/sign-in code", "/sign-in email"];
// What people type. Nothing else in an address takes any text.
const words = ["q", "tag", "mailbox", "redirect", "error"];
const id = "3f0c2b1e-7d5a-4c89-9b1f-2a6d8e4c7f10";

type Node = {
	options: { id?: string; path?: string; validateSearch?: unknown };
	fullPath: string;
	children?: Record<string, Node> | Node[];
};
const walk = (node: Node): Node[] => [
	node,
	...Object.values(node.children ?? {}).flatMap(walk),
];
async function routes() {
	const [{ routeTree }, { createRouter }] = await Promise.all([
		import("#/routeTree.gen"),
		import("@tanstack/react-router"),
	]);
	// Gives each route its full path.
	createRouter({ routeTree } as never);
	return walk(routeTree as unknown as Node);
}

it("has no page whose address takes an internal identifier", async () => {
	const found: string[] = [];
	const all = await routes();
	expect(all.length).toBeGreaterThan(60);
	for (const { options, fullPath } of all) {
		// A reference, a path of folders, and the protocols of other systems.
		for (const [, name] of (options.path ?? "").matchAll(/\$(\w*)/g))
			expect(["", "reference"]).toContain(name);
		const { validateSearch: check } = options;
		if (!check) continue;
		const parse = (value: string) => {
			const every = new Proxy<Record<string, unknown>>(
				{},
				{ get: () => value, has: () => true },
			);
			if (typeof check === "function") return check(every);
			const { shape } = check as { shape: Record<string, unknown> };
			return (check as { parse: (raw: unknown) => object }).parse(
				Object.fromEntries(Object.keys(shape).map((key) => [key, value])),
			);
		};
		for (const [key, got] of Object.entries(parse(id)))
			if (got === id && !words.includes(key)) found.push(`${fullPath} ${key}`);
	}
	expect(found.sort()).toEqual([...inSentMail, ...inSignInLink]);
}, 20000);

it("has no link or download that is written with an internal identifier", async () => {
	const files = (await readdir("src", { recursive: true })).filter(
		(file) =>
			/\.tsx?$/.test(file) && !/\.test\.|\.gen\.|(^|\/)testing\./.test(file),
	);
	expect(files.length).toBeGreaterThan(300);
	const found: string[] = [];
	for (const file of files) {
		const source = await readFile(join("src", file), "utf8");
		const report = (what: string) => found.push(`${file}: ${what}`);
		// An ID that goes into a path, a query or a hash.
		for (const [text] of source.matchAll(
			/[`"](?:\/(?:app|api|forms|news|events|records)\b|[?#])[^`"\n]*\$\{[^`\n]*`/g,
		))
			for (const [, value] of text.matchAll(/\$\{([^}]*)\}/g))
				if (
					/\b(id|\w+Id)\b/.test(value) &&
					!/(nameOf|referenceFor)\(/.test(value)
				)
					report(text);
		for (const [text] of source.matchAll(
			/(?:params|search)(?:=\{|: )\{[^}]*\b(?:id|\w+Id)\b[^}]*\}/g,
		))
			report(text);
		for (const [, name] of source.matchAll(
			/searchParams\.(?:get|has)\("(\w+)"\)/g,
		))
			if (/^id$|Id$|^version$/.test(name)) report(`reads ${name}`);
		// What goes to the clipboard, except where a superuser asks for it.
		for (const [text] of source.matchAll(/writeText\([^)]*\b(?:id|\w+Id)\b/g))
			if (!text.includes("lotId")) report(text);
	}
	expect(found).toEqual([]);
});

it("makes an address, a link and a download of a reference", () => {
	expect(addressOf("HOME-K7Q42", "12-maple-way")).toEqual({
		to: "/app/properties/$",
		params: { _splat: "HOME-K7Q42/12-maple-way" },
	});
	expect(pathOf("MAT-K7Q42")).toBe("/app/matters/MAT-K7Q42");
	expect(filePath("documents", "FILE-K7Q42", { format: "pdf" })).toBe(
		"/api/documents?ref=FILE-K7Q42&format=pdf",
	);
	// An invoice goes by its number.
	expect(pathOf("INV-00042")).toBe("/app/billing/INV-00042");
	for (const wrong of [id, "", "HOME", "HOME-AB", "XX-K7Q42", "FILE-K7Q42"])
		expect(addressOf(wrong)).toBeNull();
	for (const kind of Object.keys(places))
		expect(placeOfReference(`${kind}-K7Q42`)).toBe(
			places[kind as keyof typeof places],
		);
});
