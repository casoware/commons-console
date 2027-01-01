import { expect, it } from "vitest";
import { arrange, type Folder, type Item } from "./arrange";
import { widens, widest } from "./audience";
import { kindOf, numbered, slugOf } from "./names";

const folder = (
	id: string,
	parentId: string | null,
	audience: Folder["audience"],
	slug = id,
	position = 0,
): Folder => ({
	id,
	parentId,
	name: slug,
	slug,
	audience,
	position,
	category: "other",
});
const item = (
	id: string,
	folderId: string | null,
	audience: Item["audience"],
	slug = `${id}.pdf`,
): Item => ({ id, folderId, name: slug, slug, audience });

it("shows the board every folder in its order, with what differs inside", () => {
	const { tree, documents, holds } = arrange(
		[
			folder("b", null, "board", "b", 2),
			folder("a", null, "public", "a", 1),
			folder("a10", "a", "board", "2010"),
			folder("a9", "a", "board", "2009"),
		],
		[],
		[
			item("x", "a9", "public"),
			item("y", "a", "board"),
			item("z", null, "member"),
		],
		true,
	);
	expect(tree.map((place) => place.path)).toEqual([
		"a",
		"a/2009",
		"a/2010",
		"b",
	]);
	expect(tree[0]).toMatchObject({
		documents: 1,
		holds: { public: 1, member: 0, board: 1 },
	});
	expect(holds).toEqual({ public: 1, member: 1, board: 1 });
	expect(documents.map((one) => one.path).sort()).toEqual([
		"a/2009/x.pdf",
		"a/y.pdf",
		"z.pdf",
	]);
});
it("says nothing of hidden or empty folders, and keeps addresses apart", () => {
	const view = arrange(
		[
			folder("open", "secret", "public", "minutes"),
			folder("empty", null, "public"),
			folder("other", "hidden", "public", "minutes"),
		],
		[
			{ id: "secret", parentId: null },
			{ id: "hidden", parentId: null },
		],
		[
			item("x", "open", "public", "may.pdf"),
			item("y", "secret", "public", "letter.pdf"),
			item("z", "hidden", "public", "letter.pdf"),
			item("w", "other", "public", "may.pdf"),
		],
		false,
	);
	expect(view.tree.map((place) => place.path)).toEqual([
		"minutes",
		"minutes-2",
	]);
	expect(view.documents.map((one) => one.path).sort()).toEqual([
		"letter.pdf",
		"letter.pdf-2",
		"minutes-2/may.pdf",
		"minutes/may.pdf",
	]);
	expect(JSON.stringify(view)).not.toMatch(/secret|hidden|empty/);
});
it("writes readable addresses", () => {
	expect(slugOf("Résumé of May 2026 (final).PDF")).toBe(
		"résumé-of-may-2026-final-.pdf",
	);
	expect(slugOf("../..")).toBe("document");
	expect(numbered("Minutes.pdf", 2)).toBe("Minutes (2).pdf");
	expect(numbered(".env", 3)).toBe(".env (3)");
	expect(kindOf("a.b.docx")).toBe("DOCX");
	expect(kindOf("README")).toBe("File");
	expect(widest([])).toBe("board");
	expect(widest(["member", "public", "board"])).toBe("public");
	expect(widens("public", "member")).toBe(false);
});
