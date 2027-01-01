import { expect, it } from "vitest";
import { excerpt } from "./excerpt";

it("cuts a list text between words and says that it is cut", () => {
	const text = "The pool opens on Saturday, and the gate code changes.";
	expect(excerpt(text, text.length)).toBe(text);
	expect(excerpt(text, 28)).toBe("The pool opens on Saturday…");
	expect(excerpt(text, 24)).toBe("The pool opens on…");
	expect(excerpt(`  ${text}\n\nMore.`, 57)).toBe(
		"The pool opens on Saturday, and the gate code changes…",
	);
	for (let length = 2; length < text.length; length++)
		expect(excerpt(text, length).length).toBeLessThanOrEqual(length);
	// A text without spaces still ends, and never in half a character.
	expect(excerpt("abcdefgh", 5)).toBe("abcd…");
	expect(excerpt("ab🙂cdef", 4)).toBe("ab…");
});
