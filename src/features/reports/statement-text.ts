// Finds the closing date and the closing balance in the text of a bank's
// statement. It only fills in two fields that somebody confirms.
const names = [
	"january",
	"february",
	"march",
	"april",
	"may",
	"june",
	"july",
	"august",
	"september",
	"october",
	"november",
	"december",
];
const monthName =
	"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const date = `(?:${monthName}\\.?\\s+\\d{1,2},?\\s+\\d{4}|\\d{1,2}[/-]\\d{1,2}[/-](?:\\d{4}|\\d{2})|\\d{4}-\\d{2}-\\d{2})`;
const amount = "(\\(?-?\\s?\\$?\\s?-?\\d[\\d,]*\\.\\d{2}\\)?-?)";

/** A date as it is written in the United States, or nothing. */
export function readDay(text: string) {
	const named = new RegExp(
		`(${monthName})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})`,
		"i",
	);
	const words = named.exec(text);
	const digits = /(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})/.exec(text);
	const plain = /(\d{4})-(\d{2})-(\d{2})/.exec(text);
	const [year, month, day] = plain
		? [plain[1], plain[2], plain[3]]
		: words
			? [
					words[3],
					names.findIndex((name) =>
						name.startsWith(words[1].toLowerCase().slice(0, 3)),
					) + 1,
					words[2],
				]
			: digits
				? [digits[3].padStart(4, "20"), digits[1], digits[2]]
				: [];
	if (!year) return;
	const found = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
	const check = new Date(`${found}T00:00:00Z`);
	return !Number.isNaN(check.getTime()) &&
		check.toISOString().slice(0, 10) === found
		? found
		: undefined;
}
function centsOf(text: string) {
	const [whole, part] = text.replace(/[^\d.]/g, "").split(".");
	const cents = Number(whole) * 100 + Number(part);
	return !Number.isSafeInteger(cents)
		? undefined
		: /[-(]/.test(text)
			? -cents
			: cents;
}

export function readClosing(raw: string): { day?: string; cents?: number } {
	const text = raw.replace(/\s+/g, " ");
	// "Ending balance on March 31, 2026  $12,345.67", with or without the day.
	const balance = new RegExp(
		`(?:ending|closing|new|current statement)\\s+(?:daily\\s+)?balance(?:\\s*(?:as of|on|,)?\\s*(${date}))?[\\s:.]*${amount}`,
		"i",
	).exec(text);
	const range = new RegExp(
		`${date}\\s*(?:-|–|—|to|through|thru)\\s*(${date})`,
		"i",
	).exec(text);
	const named = new RegExp(
		`(?:statement (?:closing |ending |end )?date|closing date|(?:statement )?period ending|(?:as of|through|ending))[\\s:]*(${date})`,
		"i",
	).exec(text);
	const day = [balance?.[1], range?.[1], named?.[1]]
		.map((one) => (one ? readDay(one) : undefined))
		.find(Boolean);
	return { day, cents: balance ? centsOf(balance[2]) : undefined };
}
