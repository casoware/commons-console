// What a reference such as MAT-K7Q42 stands for, and where its record opens.
// The letters come from the triggers in the baseline migration. See "Addresses
// and references" in docs/ARCHITECTURE.md.

/** A record with an address of its own: its screen, and the page of it. */
export type Place = {
	to: Screen;
	label: string;
	page?: Record<string, string>;
};
export type Screen = (typeof screens)[number];
export const screens = [
	"/app/properties",
	"/app/matters",
	"/app/inbox",
	"/app/forms",
	"/app/website",
	"/app/announcements",
	"/app/meetings",
	"/app/voting",
	"/app/billing",
	"/app/vendors",
	"/app/accounting",
	"/app/access",
	"/app/accounts",
	"/app/export",
	"/app/migration",
] as const;
// A record without a page is on the one that the server names, because it
// depends on the record: a bill or a reimbursement, an open or a closed matter.
export const places = {
	HOME: {
		to: "/app/properties",
		page: { view: "properties" },
		label: "Home",
	},
	PER: { to: "/app/properties", page: { view: "people" }, label: "Person" },
	MAT: { to: "/app/matters", label: "Matter" },
	MAIL: { to: "/app/inbox", label: "Conversation" },
	REQ: { to: "/app/forms", page: { view: "submissions" }, label: "Submission" },
	FORM: { to: "/app/forms", page: { view: "editor" }, label: "Form" },
	POST: { to: "/app/website", page: { view: "posts" }, label: "Post" },
	NEWS: { to: "/app/announcements", label: "Announcement" },
	MTG: { to: "/app/meetings", label: "Meeting" },
	// Opens the meeting that decided it.
	RES: { to: "/app/meetings", label: "Resolution" },
	TASK: { to: "/app/meetings", page: { view: "checklist" }, label: "Task" },
	VOTE: { to: "/app/voting", label: "Contest" },
	INV: { to: "/app/billing", page: { view: "invoices" }, label: "Invoice" },
	PAY: { to: "/app/billing", page: { view: "payments" }, label: "Payment" },
	DEP: { to: "/app/billing", page: { view: "deposits" }, label: "Deposit" },
	RUN: {
		to: "/app/billing",
		page: { view: "assessments" },
		label: "Assessment run",
	},
	CYC: { to: "/app/billing", page: { view: "cycles" }, label: "Cycle" },
	VEN: { to: "/app/vendors", page: { view: "directory" }, label: "Vendor" },
	BILL: { to: "/app/vendors", label: "Bill" },
	BID: { to: "/app/vendors", page: { view: "contracts" }, label: "Proposal" },
	SVC: {
		to: "/app/vendors",
		page: { view: "contracts" },
		label: "Vendor record",
	},
	JE: {
		to: "/app/accounting",
		page: { section: "transactions" },
		label: "Journal entry",
	},
	LINE: {
		to: "/app/accounting",
		page: { section: "bank" },
		label: "Bank line",
	},
	BANK: {
		to: "/app/accounting",
		page: { section: "transactions" },
		label: "Bank account",
	},
	FUND: { to: "/app/accounting", page: { section: "funds" }, label: "Fund" },
	ACCT: {
		to: "/app/accounting",
		page: { section: "accounts" },
		label: "Ledger account",
	},
	CLOSE: {
		to: "/app/accounting",
		page: { section: "close" },
		label: "Archive",
	},
	REC: {
		to: "/app/accounting",
		page: { section: "reconcile" },
		label: "Reconciliation",
	},
	OFF: { to: "/app/access", page: { view: "offices" }, label: "Position" },
	USER: { to: "/app/accounts", label: "Account" },
	EXP: { to: "/app/export", page: { view: "packages" }, label: "Package" },
	SRC: { to: "/app/migration", page: { view: "files" }, label: "Source file" },
	IMP: { to: "/app/migration", page: { view: "history" }, label: "Import" },
	ARC: {
		to: "/app/migration",
		page: { view: "records" },
		label: "Imported record",
	},
} as const satisfies Record<string, Place>;
export type Kind = keyof typeof places;
// These are quoted or downloaded and open no screen.
export const others = ["FILE", "SLIP", "PROXY"] as const;
export type Prefix = Kind | (typeof others)[number];

const form = /^([A-Z]{2,5})-(?:[A-Z][2-9A-Z]{4}|\d{5,})$/;
/** The reference that somebody gave, in the form the database has, or null. */
export function readReference(value: unknown) {
	const reference = typeof value === "string" ? value.trim().toUpperCase() : "";
	const prefix = form.exec(reference)?.[1];
	if (!prefix) return null;
	if (!(prefix in places) && !(others as readonly string[]).includes(prefix))
		return null;
	return { reference, prefix: prefix as Prefix };
}
/** The screen and page of the record that has this reference. */
export function placeOfReference(reference: string): Place | null {
	const prefix = readReference(reference)?.prefix;
	return prefix && prefix in places ? places[prefix as Kind] : null;
}
/**
 * The address of a record. What follows the reference is for people: the
 * street, or the day of a meeting. Only the reference counts.
 */
export function addressOf(reference: string, words?: string | null) {
	const place = placeOfReference(reference);
	return (
		place && {
			to: `${place.to}/$` as const,
			params: { _splat: words ? `${reference}/${words}` : reference },
		}
	);
}
/** The same as text, for a link in an email. */
export const pathOf = (reference: string) =>
	`${placeOfReference(reference)?.to ?? "/app"}/${reference}`;
/** The address of a file. The server checks who may have it. */
export const filePath = (
	route: string,
	reference: string,
	more: Record<string, string> = {},
) => `/api/${route}?${new URLSearchParams({ ref: reference, ...more })}`;
