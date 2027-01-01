// Words for what public records say about a home, shared by the import, the
// register and the screens.

// What a deed did. Only a sale or another transfer starts a new household.
export const transferKinds = {
	sale: "Sale",
	trust: "Into a trust",
	family: "Between relatives or co-owners",
	correction: "Correction of an earlier deed",
	other: "Other transfer",
};
export type TransferKind = keyof typeof transferKinds;
export const continues = (kind: TransferKind) =>
	kind === "trust" || kind === "family" || kind === "correction";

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
