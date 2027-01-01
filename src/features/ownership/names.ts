// Public records spell a name their own way: "RIVERA, ANA M" and "Rivera Ana"
// are the Ana Rivera of the roster.
const organization =
	/\b(?:trust|trustees?|tr|estate|llc|l\.l\.c|inc|corp|corporation|company|co|bank|lp|llp|partners(?:hip)?|properties|holdings|homes|builders|development|developers|association|assn|assoc|hoa|homeowners?|hmwnrs|city|town|village|county|state)\b/i;
const suffix = /^(?:jr|sr|ii|iii|iv|esq)$/;
const legal = /^(?:llc|llp|lp|inc|corp|co|ltd|pc)$/;
// Offices shorten the words of an organization to fit their column.
const whole: Record<string, string> = {
	assoc: "association",
	assn: "association",
	asn: "association",
	assocation: "association",
	bldrs: "builders",
	bldg: "building",
	blders: "builders",
	comm: "community",
	company: "co",
	corporation: "corp",
	dev: "development",
	devel: "development",
	devs: "developers",
	est: "estates",
	fam: "family",
	hldgs: "holdings",
	hmwnrs: "homeowners",
	hmowners: "homeowners",
	homeowner: "homeowners",
	incorporated: "inc",
	limited: "ltd",
	liv: "living",
	mgmt: "management",
	natl: "national",
	prop: "properties",
	props: "properties",
	rev: "revocable",
	revoc: "revocable",
	tr: "trust",
	trs: "trustees",
	trst: "trust",
	twp: "township",
};
// First names and the short forms people use on one deed and not on the next.
const shortened = [
	"abigail abby",
	"alexander alex sandy",
	"alexandra alex sandra",
	"andrew andy drew",
	"anthony tony",
	"barbara barb",
	"benjamin ben",
	"catherine cathy cate kate",
	"charles charlie chuck",
	"christine chris tina",
	"christopher chris",
	"daniel dan danny",
	"deborah deb debbie debra",
	"donald don",
	"dorothy dot",
	"edward ed eddie ted",
	"elizabeth liz beth betty eliza lisa",
	"frederick fred",
	"gerald jerry",
	"gregory greg",
	"jacob jake",
	"james jim jimmy jamie",
	"jeffrey jeff",
	"jennifer jen jenny",
	"john jack johnny",
	"jonathan jon",
	"joseph joe joey",
	"judith judy",
	"katherine kate kathy katie kat kit kathryn",
	"kenneth ken",
	"lawrence larry",
	"margaret maggie meg peggy",
	"matthew matt",
	"michael mike",
	"nicholas nick",
	"pamela pam",
	"patricia pat patty tricia",
	"patrick pat",
	"peter pete",
	"philip phil",
	"raymond ray",
	"rebecca becky",
	"richard rich rick dick",
	"robert bob bobby rob",
	"ronald ron",
	"samuel sam",
	"samantha sam",
	"stephen steve steven",
	"susan sue",
	"theodore ted theo",
	"theresa terry tess",
	"thomas tom tommy",
	"timothy tim",
	"victoria vicky",
	"walter walt",
	"william bill billy will liam",
	"zachary zach",
].map((line) => line.split(" "));
// The names each one can be short for, by their place in the list.
const nicknames = new Map<string, number[]>();
for (const [i, names] of shortened.entries())
	for (const name of names)
		nicknames.set(name, [...(nicknames.get(name) ?? []), i]);
// An import compares the same few hundred names with each other many times, so
// each spelling is read once. The list starts over before it grows large.
function once<T>(read: (name: string) => T) {
	const known = new Map<string, T>();
	return (name: string): T => {
		const earlier = known.get(name);
		if (earlier !== undefined) return earlier;
		const found = read(name);
		if (known.size >= 5000) known.clear();
		known.set(name, found);
		return found;
	};
}
export const isOrganization = once((name) => organization.test(name));
export const isTrust = (name: string) =>
	/\b(?:trust|trustees?|tr)\b/i.test(name);

const clean = (text: string) => text.replace(/\s+/g, " ").trim();
const capital = (word: string) =>
	word.length <= 3 && /^(?:llc|llp|lp|inc|ii|iii|iv)$/i.test(word)
		? /^inc$/i.test(word)
			? "Inc"
			: word.toUpperCase()
		: word
				.toLowerCase()
				.replace(/(?:^|[-'’])\p{L}/gu, (start) => start.toUpperCase());
// Names in capitals become ordinary ones. Mixed case is somebody's spelling.
const cased = (name: string) =>
	/\p{Ll}/u.test(name) ? name : name.split(" ").map(capital).join(" ");

// "Rivera, Ana M" and, where the file writes the last name first, "RIVERA ANA M".
function ordered(name: string, surnameFirst: boolean) {
	if (isOrganization(name)) return clean(name.replace(/,(?=\s|$)/g, " "));
	const comma = name.indexOf(",");
	if (comma > 0) {
		const rest = clean(name.slice(comma + 1).replaceAll(",", " "));
		// "Ana Rivera, Jr" has no first name after the comma.
		return suffix.test(rest.toLowerCase().replaceAll(".", ""))
			? clean(name.replace(",", " "))
			: clean(`${rest} ${name.slice(0, comma)}`);
	}
	const words = name.split(" ");
	return surnameFirst && words.length > 1
		? [...words.slice(1), words[0]].join(" ")
		: name;
}
// The people and entities one cell names. "Rivera, Ana & Luis" are two Riveras.
export function parties(text: string, surnameFirst = false): string[] {
	const found: string[] = [];
	for (const group of text
		.split(/[;|\n]/)
		.map(clean)
		.filter(Boolean)) {
		const names = isOrganization(group)
			? [group]
			: group
					.split(/\s*&\s*|\s+and\s+/i)
					.map(clean)
					.filter(Boolean);
		const lead = names[0] ?? "";
		const comma = lead.indexOf(",");
		const last = names.at(-1)?.split(" ") ?? [];
		for (const [i, name] of names.entries()) {
			const alone = !name.includes(" ") && !name.includes(",");
			const whole =
				i && comma > 0 && !name.includes(",") && name.split(" ").length < 3
					? `${lead.slice(0, comma)}, ${name}`
					: i && alone && surnameFirst
						? `${lead.split(" ")[0]} ${name}`
						: !i && alone && names.length > 1 && last.length > 1
							? `${name} ${last.at(-1)}`
							: name;
			found.push(cased(ordered(whole, surnameFirst)));
		}
	}
	return union([], found);
}

const plain = once((name): readonly string[] =>
	name
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/['’.]/g, "")
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean),
);
const words = (name: string) =>
	plain(name).filter((word) => !suffix.test(word));
const generation = (name: string) =>
	plain(name).find((word) => suffix.test(word) && word !== "esq") ?? "";
// Middle initials come and go between records.
const significant = once((name): readonly string[] => {
	const all = words(name);
	const long = all.filter((word) => word.length > 1);
	return long.length > 1 ? long : all;
});
// The words of an organization in full, without what the law adds.
const entity = once((name) => {
	const all = plain(name)
		.filter((word) => word !== "the")
		.flatMap((word) =>
			word === "hoa"
				? ["homeowners", "association"]
				: (whole[word] ?? word).split(" "),
		);
	const named = all.filter((word) => !legal.test(word));
	return { all, named: named.length ? named : all };
});
const within = (small: readonly string[], large: readonly string[]) =>
	small.every((word) => large.includes(word));
// At most one letter added, dropped, changed or swapped with its neighbor.
function near(a: string, b: string) {
	if (a === b) return true;
	if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1)
		return false;
	let i = 0;
	while (i < a.length && a[i] === b[i]) i++;
	const [x, y] = [a.slice(i), b.slice(i)];
	return (
		x.slice(1) === y.slice(1) ||
		x.slice(1) === y ||
		x === y.slice(1) ||
		(x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2))
	);
}
// "Kate" and "Katherine", "K" and "Katherine", or one letter off.
const close = (a: string, b: string) =>
	near(a, b) ||
	(Math.min(a.length, b.length) === 1 && a[0] === b[0]) ||
	(Math.min(a.length, b.length) > 2 && (a.startsWith(b) || b.startsWith(a))) ||
	!!nicknames.get(a)?.some((i) => nicknames.get(b)?.includes(i));
const couple = (name: string) =>
	isOrganization(name) ? [] : name.split(/\s*&\s*|\s+and\s+/i).filter(Boolean);
// A roster can hold two people under one name.
export const isCouple = (name: string) => couple(name).length > 1;

export type Likeness = "same" | "similar" | null;
export type Compare = (a: string, b: string) => Likeness;
// What the spelling alone says. "similar" is a question for a person.
export const compareNames: Compare = (a, b) => {
	const [x, y] = [significant(a), significant(b)];
	if (!x.length || !y.length) return null;
	if (isOrganization(a) || isOrganization(b)) {
		// A trust or company that carries a person's name is not that person.
		if (!isOrganization(a) || !isOrganization(b) || isTrust(a) !== isTrust(b))
			return null;
		const [p, q] = [entity(a), entity(b)];
		const equal = (m: string[], n: string[]) =>
			m.length === n.length && within(m, n) && within(n, m);
		if (equal(p.all, q.all)) return "same";
		// The legal form is missing or another one, or the name is cut short.
		const cut = (short: string[], long: string[]) =>
			short.length > 1 &&
			short.every(
				(word, i) =>
					long[i] === word ||
					(i === short.length - 1 &&
						word.length > 2 &&
						long[i]?.startsWith(word)),
			);
		const [m, n] = [p.named, q.named];
		return equal(m, n) || cut(m, n) || cut(n, m) ? "similar" : null;
	}
	const [one, two] = [couple(a), couple(b)];
	if (one.length > 1 || two.length > 1) {
		const found = parties(a).flatMap((m) =>
			parties(b).map((n) => compareNames(m, n)),
		);
		return found.includes("same")
			? "same"
			: found.includes("similar")
				? "similar"
				: null;
	}
	const [junior, senior] = [generation(a), generation(b)];
	const alike =
		junior && senior && junior !== senior ? "similar" : ("same" as const);
	if (x.length > 1 && y.length > 1 && (within(x, y) || within(y, x)))
		return alike;
	// "Mary Ann" and "Maryann" are one name.
	if (x.join("") === y.join("")) return alike;
	if (x.length < 2 || y.length < 2) return null;
	// Every word of the shorter name needs its own word in the longer one, and
	// at least one of them has to be the same: the last name, as a rule.
	const [few, many] = x.length <= y.length ? [x, [...y]] : [y, [...x]];
	let exact = 0;
	for (const word of few) {
		const at = many.includes(word)
			? many.indexOf(word)
			: many.findIndex((other) => !few.includes(other) && close(word, other));
		if (at < 0) return null;
		if (many[at] === word) exact++;
		many.splice(at, 1);
	}
	return exact || few.every((word) => word.length > 3) ? "similar" : null;
};

// One spelling of a name, whatever its case, order and punctuation.
export const nameKey = once((name) =>
	[...(isOrganization(name) ? entity(name).all : plain(name))].sort().join(" "),
);
// What a person decided about two names. Without a home it holds for every home.
export type Answer = {
	home: string | null;
	name: string;
	other: string;
	same: boolean;
};
// Compares names as people decided before, and by their spelling otherwise.
export function judge(
	answers: readonly Answer[],
	// Names that stand side by side on one deed or on the roster are two people.
	together: readonly (readonly string[])[] = [],
): Compare {
	if (!answers.length && !together.length) return compareNames;
	const list = [...answers]
		// The answer for a home outranks the one for every home.
		.sort((a, b) => Number(!a.home) - Number(!b.home))
		.map((answer) => ({
			...answer,
			keys: [nameKey(answer.name), nameKey(answer.other)],
		}));
	const apart = together.map((names) => names.map(nameKey));
	const fits = (name: string, key: string, answer: string, known: string) =>
		key === known || compareNames(name, answer) === "same";
	return (a, b) => {
		const [x, y] = [nameKey(a), nameKey(b)];
		if (x === y) return "same";
		const exact = list.find(
			({ keys: [p, q] }) => (p === x && q === y) || (p === y && q === x),
		);
		if (exact) return exact.same ? "same" : null;
		const spelled = compareNames(a, b);
		if (spelled === "same") return spelled;
		const known = list.find(
			({ name, other, keys: [p, q] }) =>
				(fits(a, x, name, p) && fits(b, y, other, q)) ||
				(fits(b, y, name, p) && fits(a, x, other, q)),
		);
		if (known) return known.same ? "same" : null;
		return spelled && apart.some((k) => k.includes(x) && k.includes(y))
			? null
			: spelled;
	};
}

export const sameName = (a: string, b: string, compare = compareNames) =>
	compare(a, b) === "same";
export const listed = (
	name: string,
	names: readonly string[],
	compare = compareNames,
) => names.some((other) => compare(name, other));
// Both lists, each name once.
export function union(
	a: readonly string[],
	b: readonly string[],
	compare = compareNames,
) {
	const all = [...a];
	for (const name of b)
		if (!all.some((n) => sameName(n, name, compare))) all.push(name);
	return all;
}
// Somebody's trust, or a relative with the same last name.
export function related(a: string, b: string) {
	const [x, y] = [words(a), words(b)];
	if (isTrust(a) !== isTrust(b)) {
		const [trust, person] = isTrust(a) ? [x, y] : [y, x];
		return trust.includes(person.at(-1) ?? "");
	}
	return (
		!isOrganization(a) &&
		!isOrganization(b) &&
		x.length > 1 &&
		y.length > 1 &&
		x.at(-1) === y.at(-1)
	);
}
// Somebody who lends on a home. A mortgage in an index names one as if it were
// the buyer.
export const isLender = (name: string) =>
	/\b(?:bank|mortgages?|lend(?:er|ing)|loans?|credit union|savings|mers|financial|funding)\b/i.test(
		name,
	);
