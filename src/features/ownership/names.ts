// Public records spell a name their own way: "RIVERA, ANA M" and "Rivera Ana"
// are the Ana Rivera of the roster.
const organization =
	/\b(?:trust|trustees?|estate|llc|l\.l\.c|inc|corp|corporation|company|co|bank|lp|llp|partners(?:hip)?|properties|holdings|homes|builders|development|developers|association|city|town|village|county|state)\b/i;
const suffix = /^(?:jr|sr|ii|iii|iv|esq)$/;
export const isOrganization = (name: string) => organization.test(name);
export const isTrust = (name: string) => /\b(?:trust|trustees?)\b/i.test(name);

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

const words = (name: string) =>
	name
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/['’.]/g, "")
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word && !suffix.test(word));
// Middle initials come and go between records.
const significant = (name: string) => {
	const all = words(name);
	const long = all.filter((word) => word.length > 1);
	return long.length > 1 ? long : all;
};
const within = (small: string[], large: string[]) =>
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
export type Likeness = "same" | "similar" | null;
export function compareNames(a: string, b: string): Likeness {
	const [x, y] = [significant(a), significant(b)];
	if (!x.length || !y.length) return null;
	if (isOrganization(a) || isOrganization(b)) {
		// A trust that carries a person's name is not that person.
		const [p, q] = [words(a), words(b)];
		return p.length === q.length && within(p, q) ? "same" : null;
	}
	if (x.length > 1 && y.length > 1 && (within(x, y) || within(y, x)))
		return "same";
	if (x.join(" ") === y.join(" ")) return "same";
	return x.length === y.length &&
		x.length > 1 &&
		x.every((word) => y.some((other) => near(word, other)))
		? "similar"
		: null;
}
export const sameName = (a: string, b: string) => compareNames(a, b) === "same";
export const listed = (name: string, names: readonly string[]) =>
	names.some((other) => compareNames(name, other));
// Both lists, each name once.
export function union(a: readonly string[], b: readonly string[]) {
	const all = [...a];
	for (const name of b) if (!all.some((n) => sameName(n, name))) all.push(name);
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
