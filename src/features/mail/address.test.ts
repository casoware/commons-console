import { expect, it } from "vitest";
import { inboxSearch, mailboxKey, resolveInbox } from "./address";

const boxes = [
	{ id: "1", address: "board@example.test" },
	{ id: "2", address: "office@example.test" },
	{ id: "3", address: "office@other.test" },
];
const start = { mailboxId: "1", folder: "mine" as const };

it("names a mailbox by what people call it", () => {
	expect(boxes.map((box) => mailboxKey(box, boxes))).toEqual([
		"board",
		"office@example.test",
		"office@other.test",
	]);
});

it("starts where the person chose, and only without another choice", () => {
	const at = (search: object) =>
		resolveInbox(inboxSearch.parse(search), boxes, start);
	expect(at({})).toMatchObject({ view: "mine", mailboxId: "1", page: 0 });
	expect(at({ folder: "unassigned", mailbox: "all" })).toMatchObject({
		view: "unassigned",
		mailboxId: undefined,
	});
	expect(at({ mailbox: "office@other.test" })).toMatchObject({
		view: "open",
		mailboxId: "3",
	});
	expect(at({ q: "gate", page: 3 })).toMatchObject({
		view: "all",
		q: "gate",
		page: 2,
	});
	// A mailbox that is gone, and values nobody can choose.
	expect(at({ mailbox: "gone", folder: "none", page: -1 })).toMatchObject({
		view: "open",
		mailboxId: undefined,
		page: 0,
	});
});
