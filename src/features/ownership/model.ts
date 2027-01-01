// Words for what public records say about a home, shared by the import, the
// register and the screens.

// What a deed did. Only a sale or another transfer starts a new household.
export const transferKinds = {
	sale: "Sale",
	trust: "Into a trust",
	family: "Between relatives or co-owners",
	correction: "Correction of an earlier deed",
	other: "Other transfer",
	none: "Not a transfer (mortgage or other paper)",
};
export type TransferKind = keyof typeof transferKinds;
export const continues = (kind: TransferKind) =>
	kind === "trust" || kind === "family" || kind === "correction";

// An index of deeds lists mortgages and releases too. The lender in one of them
// never owns the home.
export const isPaper = (words: string) =>
	/\b(?:mortgages?|deed of trust|security (?:deed|instrument)|satisfaction|release of|assignment|lis pendens|subordination|ucc)\b/i.test(
		words,
	) ||
	(/\bliens?\b/i.test(words) && !/\bdeed\b/i.test(words));

// Each list is the better witness for some facts. The office that records
// deeds knows the recording date and the names. A list of sales knows the
// closing, the contract and the price.
export const bases = {
	index: "Index of recorded deeds",
	sales: "List of sales",
};
export type Basis = keyof typeof bases;

export const instrumentKinds = {
	declaration: "Declaration",
	bylaws: "Bylaws",
	amendment: "Amendment",
	covenant: "Covenant or restriction",
	map: "Map or plat",
	easement: "Easement",
	deed: "Deed to the association",
	lien: "Lien",
	satisfaction: "Satisfaction or release",
	notice: "Court notice",
	other: "Other document",
};
export type InstrumentKind = keyof typeof instrumentKinds;

// How long a confirmed address for legal papers counts as checked.
export const confirmMonths = 12;
export function confirmBy(day: string | null) {
	if (!day) return null;
	const date = new Date(`${day}T12:00:00Z`);
	date.setUTCMonth(date.getUTCMonth() + confirmMonths);
	return date.toISOString().slice(0, 10);
}

// One spelling of a reference to a recorded document: "2031-00012045",
// "2031/12045" and "2031 12045" name the same one.
export const referenceKey = (text: string) =>
	text
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter(Boolean)
		.map((part) => part.replace(/^0+(?=\d)/, ""))
		.join("-");
// Whether one reference comes before another of the same office: a lower number
// of one series, or an earlier page. Null when the two cannot be compared.
export function compareReferences(a: string | null, b: string | null) {
	const [x, y] = [a, b].map((text) => referenceKey(text ?? "").split("-"));
	if (!x[0] || !y[0] || x.length !== y.length) return null;
	for (const [i, part] of x.entries()) {
		if (part === y[i]) continue;
		const numbers = /^\d+$/.test(part) && /^\d+$/.test(y[i]);
		return numbers ? Number(part) - Number(y[i]) : null;
	}
	return null;
}
// Offices write parcel numbers with their own separators, so only case and
// spacing are ignored.
export const parcelKey = (text: string) =>
	text.replace(/\s+/g, "").toLowerCase();
export const lotKey = (text: string) =>
	text
		.toLowerCase()
		.replace(/^\W*lots?\b\W*/, "")
		.replace(/\s+/g, "")
		.replace(/^0+(?=\d)/, "");

export const displayDay = (day: string | null) =>
	day
		? new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
				month: "short",
				day: "numeric",
				year: "numeric",
				timeZone: "UTC",
			})
		: "";
