// People know a home by its street address. Every screen, document and message
// names, sorts and finds homes through these functions. The lot ID is an
// internal key.

// Postal abbreviations, so "12 Oak Drive" and "12 Oak Dr." are one address.
const short: Record<string, string> = {
	alley: "aly",
	avenue: "ave",
	av: "ave",
	blv: "blvd",
	boulevard: "blvd",
	circle: "cir",
	circ: "cir",
	court: "ct",
	crt: "ct",
	cove: "cv",
	crescent: "cres",
	crossing: "xing",
	drive: "dr",
	drv: "dr",
	glen: "gln",
	grove: "grv",
	heights: "hts",
	highway: "hwy",
	hill: "hl",
	hollow: "holw",
	knoll: "knl",
	landing: "lndg",
	lane: "ln",
	la: "ln",
	meadow: "mdw",
	meadows: "mdws",
	orchard: "orch",
	parkway: "pkwy",
	pky: "pkwy",
	place: "pl",
	plaza: "plz",
	point: "pt",
	ridge: "rdg",
	road: "rd",
	square: "sq",
	street: "st",
	str: "st",
	terrace: "ter",
	terr: "ter",
	trace: "trce",
	trail: "trl",
	valley: "vly",
	view: "vw",
	wy: "way",
	apartment: "apt",
	building: "bldg",
	suite: "ste",
	north: "n",
	south: "s",
	east: "e",
	west: "w",
	northeast: "ne",
	northwest: "nw",
	southeast: "se",
	southwest: "sw",
};
const brief = (word: string) =>
	Object.hasOwn(short, word) ? short[word] : word;
export const normalize = (text: string) =>
	text.normalize("NFKC").replace(/\s+/g, " ").trim();
const unit = /^(?:apt|apartment|unit|suite|ste|bldg|building|floor|fl|#)\b|^#/i;
// The part of an address that names the home: number, street and unit, without
// the town, state and ZIP code.
function parts(address: string) {
	const lines = address.split(/[\n,]/).map(normalize).filter(Boolean);
	const units = lines.filter((line) => unit.test(line));
	const rest = lines.filter((line) => !unit.test(line));
	// A comma after the house number does not end the street, and a parcel
	// without a house number is not named by its number alone.
	const street = !rest[1]
		? (rest[0] ?? "")
		: !/\p{L}/u.test(rest[0])
			? `${rest[0]} ${rest[1]}`
			: /^(?:lot|parcel|block|tract)\b/i.test(rest[0])
				? `${rest[0]}, ${rest[1]}`
				: rest[0];
	return { street, units };
}
// "12 Alder Lane" or "12 Alder Lane, Unit 3".
export function shortAddress(address: string) {
	const { street, units } = parts(address);
	return [street, ...units].filter(Boolean).join(", ");
}
// One spelling of an address, to tell whether two records are the same home. One
// file gives the town and ZIP code, and the next only the street.
export const streetKey = (text: string) =>
	shortAddress(text)
		.toLowerCase()
		.replace(/[.,#]/g, " ")
		.split(" ")
		.filter(Boolean)
		.map(brief)
		.join(" ");

const endings = new Set(
	"aly ave blvd cir ct cv cres xing dr gln grv hts hl holw hwy knl lndg ln loop mdw mdws path pkwy pl plz pt rdg rd row run sq st ter trce trl vw walk way".split(
		" ",
	),
);
// The key of an address without its last word when that only says what kind of
// street it is. Some offices leave it out.
export function bareStreet(address: string) {
	const words = streetKey(address).split(" ");
	const ends = words.length > 2 && endings.has(words.at(-1) ?? "");
	return {
		bare: (ends ? words.slice(0, -1) : words).join(" "),
		ending: ends ? words.at(-1) : undefined,
	};
}

// The whole address on one line.
export const fullAddress = (address: string) =>
	address.split("\n").map(normalize).filter(Boolean).join(", ");
// Records made before homes were named by address start with the lot ID.
export const recordedAddress = (label: string) =>
	shortAddress(label.split(" · ").at(-1) ?? label);

const collator = new Intl.Collator("en", { numeric: true });
function position(address: string) {
	const { street, units } = parts(address);
	const inline = /^(.*\S)\s+((?:apt|apartment|unit|suite|ste)\b.*|#.*)$/i.exec(
		street,
	);
	const [, number, suffix, name] =
		/^(\d+)((?:[a-z]|-\w+)?(?: \d\/\d)?) (.+)$/i.exec(inline?.[1] ?? street) ??
		[];
	return [
		streetKey(name ?? inline?.[1] ?? street),
		number ?? "",
		(suffix ?? "").toLowerCase(),
		streetKey([inline?.[2], ...units].filter(Boolean).join(" ")),
		normalize(address),
	];
}
// By street, then house number, then unit. Numbers sort as numbers.
export function sortHomes<T>(
	homes: readonly T[],
	address: (home: T) => string,
) {
	return homes
		.map((home) => ({ home, at: position(address(home)) }))
		.sort((a, b) => {
			for (const [i, part] of a.at.entries()) {
				const order = collator.compare(part, b.at[i]);
				if (order) return order;
			}
			return 0;
		})
		.map(({ home }) => home);
}

type Home = { id: string; street: string; lot: string };
// What a list calls each home. Parcels without a house number can share an
// address, and then something must tell them apart: the lot ID for the offices
// that manage properties, and a plain number for everybody else.
export function homeNames(homes: readonly Home[], { lots = false } = {}) {
	const shared = new Map<string, Set<string>>();
	for (const { id, street } of byLot(homes)) {
		const key = streetKey(street);
		shared.set(key, (shared.get(key) ?? new Set()).add(id));
	}
	return new Map(
		homes.map(({ id, street, lot }) => {
			const name = shortAddress(street);
			const same = [...(shared.get(streetKey(street)) ?? [])];
			if (same.length < 2) return [id, name];
			return [id, `${name} (${lots ? `lot ${lot}` : same.indexOf(id) + 1})`];
		}),
	);
}
const byLot = <T extends Home>(homes: readonly T[]) =>
	[...homes].sort((a, b) => collator.compare(a.lot, b.lot));
// The homes of a list, named and in street order.
export function namedHomes<T extends Home>(
	homes: readonly T[],
	options?: { lots?: boolean },
) {
	const names = homeNames(homes, options);
	return sortHomes(byLot(homes), (home) => home.street).map(
		({ street: _street, lot: _lot, ...home }) => ({
			...home,
			name: names.get(home.id) ?? "",
		}),
	);
}

const plain = (text: string) =>
	normalize(text)
		.toLowerCase()
		.replace(/['’]/g, "")
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
// Finds text whatever its case, spacing, punctuation and street abbreviations.
// The last word may be unfinished. A house number must be whole once more
// follows it, so that "2 alder" does not find 12 Alder Lane.
export function finder(term: string) {
	const wanted = plain(term);
	const words = wanted.split(" ").filter(Boolean);
	return (...values: (string | null | undefined)[]) =>
		!words.length ||
		values.some((value) => {
			if (!value) return false;
			const text = plain(value);
			if (!/^\d/.test(wanted) && text.includes(wanted)) return true;
			const found = text.split(" ");
			return words.every((word, i) =>
				found.some(
					(other) =>
						brief(other) === brief(word) ||
						(i === words.length - 1 && other.startsWith(word)),
				),
			);
		});
}
