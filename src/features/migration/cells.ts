import { date, decimal } from "@formless63/messy-table";
import { z } from "zod";
import { formatAmount } from "../accounting/journal";
import { accountKinds } from "../accounting/setup";
import { instrumentKinds, transferKinds } from "../ownership/model";
import { bareStreet, normalize, streetKey } from "../properties/address";
import { categories, charges } from "./history-model";
import {
	type DateOrder,
	type From,
	kinds,
	preferences,
	relations,
} from "./input";

export { bareStreet, normalize, streetKey };
export const key = (text: string) => normalize(text).toLowerCase();

export function groupBy<T>(items: T[], f: (item: T) => string | null) {
	const map = new Map<string, T[]>();
	for (const item of items) {
		const value = f(item);
		if (!value) continue;
		const list = map.get(value);
		if (list) list.push(item);
		else map.set(value, [item]);
	}
	return map;
}

function piece(
	cells: readonly string[],
	{ column, take, at }: { column: number; take?: string; at?: string },
) {
	const text = (cells[column] ?? "").trim();
	if (!take || !at) return text;
	const index = text.indexOf(at);
	if (index === -1) return take === "before" ? text : "";
	return (
		take === "before" ? text.slice(0, index) : text.slice(index + at.length)
	).trim();
}
// The words of the source, before any translation.
export function sourceText(cells: readonly string[], from: From) {
	if (typeof from === "number") return (cells[from] ?? "").trim();
	return from.parts
		.map((part) => piece(cells, part))
		.filter(Boolean)
		.join(from.join);
}
export function readField(cells: readonly string[], from?: From) {
	if (from === undefined) return "";
	const text = sourceText(cells, from);
	if (typeof from === "number") return text;
	return from.values?.[key(text)] ?? (text || from.otherwise || "");
}
export const columnsOf = (from: From) =>
	typeof from === "number" ? [from] : from.parts.map((p) => p.column);

const flags = {
	y: "yes",
	true: "yes",
	"1": "yes",
	x: "yes",
	n: "no",
	false: "no",
	"0": "no",
};
// Words that need no translation. Anything else is the operator's to place.
const words = {
	kind: {
		individual: "individual",
		person: "individual",
		trust: "trust",
		entity: "entity",
		company: "entity",
		corporation: "entity",
		llc: "entity",
	},
	relation: {
		owner: "owner",
		"co-owner": "owner",
		"co owner": "owner",
		coowner: "owner",
		homeowner: "owner",
		"title holder": "owner",
		tenant: "tenant",
		renter: "tenant",
		lessee: "tenant",
		occupant: "occupant",
		resident: "occupant",
		"former owner": "former",
		"previous owner": "former",
		"prior owner": "former",
		"past owner": "former",
		"ex-owner": "former",
	},
	preference: {
		email: "email",
		"e-mail": "email",
		mail: "postal",
		paper: "postal",
		"paper mail": "postal",
		"us mail": "postal",
		letter: "postal",
		postal: "postal",
		both: "both",
		phone: "phone",
		call: "phone",
		telephone: "phone",
		voice: "phone",
		text: "text",
		texting: "text",
		"text message": "text",
		sms: "text",
		"phone/text": "mobile",
		"text/phone": "mobile",
		"call or text": "mobile",
		"phone or text": "mobile",
		"text or call": "mobile",
		cell: "mobile",
		mobile: "mobile",
	},
	charge: {
		assessment: "assessment",
		dues: "assessment",
		"late fee": "late",
		"late fees": "late",
		late: "late",
		legal: "legal",
		"legal cost": "legal",
		"legal fees": "legal",
		other: "other",
	},
	account: {
		asset: "asset",
		bank: "asset",
		"accounts receivable": "asset",
		"fixed asset": "asset",
		"other current asset": "asset",
		liability: "liability",
		"accounts payable": "liability",
		"credit card": "liability",
		"other current liability": "liability",
		equity: "equity",
		income: "income",
		"other income": "income",
		revenue: "income",
		expense: "expense",
		"other expense": "expense",
	},
	ordinary: flags,
	newHome: flags,
	transferKind: {
		"arms length": "sale",
		"arm's length": "sale",
		"ordinary sale": "sale",
		"trust transfer": "trust",
		relatives: "family",
		"between relatives": "family",
		"correction deed": "correction",
		"corrective deed": "correction",
		mortgage: "none",
		"deed of trust": "none",
		"not a transfer": "none",
	},
	documentKind: {
		plat: "map",
		"plat map": "map",
		"subdivision map": "map",
		"filed map": "map",
		covenants: "covenant",
		restrictions: "covenant",
		"restrictive covenant": "covenant",
		"declaration of covenants": "declaration",
		"by-laws": "bylaws",
		"amended declaration": "amendment",
		"amendment to declaration": "amendment",
		"right of way": "easement",
		"warranty deed": "deed",
		"quitclaim deed": "deed",
		"satisfaction of lien": "satisfaction",
		"release of lien": "satisfaction",
		release: "satisfaction",
		"lis pendens": "notice",
		"notice of pendency": "notice",
	},
} satisfies Record<string, Record<string, string>>;
// What each choice field accepts, with the label people see.
export const choices: Record<string, Record<string, string>> = {
	kind: kinds,
	relation: relations,
	preference: preferences,
	charge: charges,
	category: { ...categories, skip: "Leave out" },
	account: accountKinds,
	ordinary: { yes: "Yes", no: "No" },
	newHome: { yes: "Yes", no: "No" },
	transferKind: transferKinds,
	documentKind: { ...instrumentKinds, skip: "Leave out" },
};

export function choose(field: string, text: string) {
	const word = key(text);
	if (Object.hasOwn(choices[field], word)) return word;
	const known = (words as Record<string, Record<string, string>>)[field];
	return known && Object.hasOwn(known, word) ? known[word] : null;
}

const readers = {
	iso: date(),
	mdy: date({ order: "mdy" }),
	dmy: date({ order: "dmy" }),
};
export const readDate = (text: string, order: DateOrder = "iso") =>
	readers[order](text);
const money = decimal();
export function readCents(text: string): {
	value: bigint | null;
	problem?: string;
} {
	const { value, problem } = money(text);
	if (problem || value === null) return { value: null, problem };
	if (!/^-?\d{1,17}(?:\.\d{1,2})?$/.test(value))
		return { value: null, problem: `"${text}" has more than two decimals` };
	const [whole, part = ""] = value.replace("-", "").split(".");
	return {
		value:
			BigInt(whole + part.padEnd(2, "0")) * (value.startsWith("-") ? -1n : 1n),
	};
}
// Placeholders that a program writes into an empty contact field.
export const given = (text: string) =>
	/^(?:-+|n\/?a|none|null)$/i.test(text.trim()) ? "" : text;

// A fee as the file states it. Some exports show it as money out.
export function readFee(text: string) {
	if (!given(text)) return 0;
	const { value } = readCents(text);
	return value === null ? null : Number(value < 0n ? -value : value);
}

const dateFields = [
	"starts",
	"ends",
	"date",
	"due",
	"recorded",
	"deedDate",
	"closed",
	"contract",
	"filed",
];
const moneyFields = [
	"amount",
	"late",
	"legal",
	"open",
	"inflow",
	"outflow",
	"fee",
	"price",
	"assessed",
];
// Fields whose words the operator translates to a fund or an account.
export const translated = [
	"fund",
	"bank",
	"contra",
	"lateAccount",
	"legalAccount",
	"offset",
	"debit",
	"credit",
];
// One cell as the import will read it, for the preview beside each field.
export function interpret(
	field: string,
	text: string,
	order?: DateOrder,
): { value: string; problem?: string } {
	if (!text) return { value: "" };
	if (dateFields.includes(field)) {
		const { value, problem } = readDate(text, order);
		return { value: value ?? "", problem };
	}
	if (moneyFields.includes(field)) {
		const { value, problem } = readCents(text);
		return { value: value === null ? "" : formatAmount(value), problem };
	}
	// A kind of transfer the file words its own way only guides the suggestion.
	if (field in choices && (field !== "transferKind" || choose(field, text))) {
		const value = choose(field, text);
		return value
			? { value: choices[field][value] }
			: { value: "", problem: `"${text}" needs a translation` };
	}
	if (field === "email" && given(text))
		return z.email().safeParse(text).success
			? { value: text }
			: { value: text, problem: `"${text}" is not an email address` };
	if (field === "cents" && !/^-?\d+$/.test(text))
		return { value: text, problem: `"${text}" is not whole cents` };
	return { value: text };
}
