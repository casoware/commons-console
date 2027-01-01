import { expect, it } from "vitest";
import {
	cleanSignature,
	forwardMark,
	signatureBlock,
	signed,
	splitQuote,
	unformatted,
} from "./signature";

const words = {
	name: "Ann *Star* Lee",
	office: "Secretary",
	mailbox: "Board",
	association: "Maple Hollow",
};

it("says who sent a message, with or without a signature of their own", () => {
	const plain = (own: string, template: string, more = {}) =>
		unformatted(signatureBlock(own, template, { ...words, ...more }));
	expect(plain("", "")).toBe("Ann *Star* Lee\nSecretary");
	expect(plain("", "", { office: "" })).toBe("Ann *Star* Lee");
	expect(plain("Ann\n{office}", "{association}")).toBe(
		"Ann\nSecretary\n\nMaple Hollow",
	);
	expect(
		plain(
			"Ann",
			"{signature}\n{office}, {association}\nReplies reach the board.",
		),
	).toBe("Ann\nSecretary, Maple Hollow\nReplies reach the board.");
	// A line about an office goes away when there is none.
	expect(plain("Ann\n{office}", "", { office: "" })).toBe("Ann");
	// The words of a person are never read as the words of the mailbox.
	expect(plain("$& {signature}", "{signature}!")).toBe("$& {signature}!");
});

it("puts the signature above a forwarded message", () => {
	const forwarded = `${forwardMark}\nFrom: a@example.test\n\nText`;
	expect(signed(`See below.\n\n${forwarded}`, "Ann")).toBe(
		`See below.\n\nAnn\n\n${forwarded}`,
	);
	expect(signed("Text", null)).toBe("Text");
});

it("keeps control characters and long gaps out of a signature", () => {
	expect(cleanSignature(" Ann\u0000\u202e \r\n\n\n\nBoard\ud800 ")).toBe(
		"Ann\n\nBoard",
	);
});

it("finds the older text under an answer", () => {
	expect(
		splitQuote(
			"Yes.\n\nOn Mon, Jan 4, 2027 at 9:00 AM Board <b@example.test>\nwrote:\n> Really?",
		),
	).toMatchObject({ text: "Yes." });
	expect(splitQuote("Yes.\n> Really?\n> Sure?")).toEqual({
		text: "Yes.",
		quoted: "> Really?\n> Sure?",
	});
	expect(
		splitQuote("Yes.\n\n----- Original Message -----\nFrom: Board\nReally?"),
	).toMatchObject({ text: "Yes." });
	for (const all of [
		"> Only a quotation",
		"No quotation",
		"Ok\n> One?\nYes\n> Two?\nNo",
	])
		expect(splitQuote(all)).toEqual({ text: all, quoted: "" });
});
