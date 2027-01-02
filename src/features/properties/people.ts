import { capacities } from "./capacity";

// Who lives in or owns a home today, and who is history. The server asks
// `currentPerson` for everything that sends or decides.
type Link = {
	personId: string | null;
	propertyId: string;
	role: keyof typeof capacities;
	startsOn: string | null;
	endsOn: string | null;
};
export type Roster<L extends Link = Link> = {
	relationships: L[];
	lots: { id: string; status: string }[];
};
export const showing = {
	current: "Current",
	former: "Former",
	everyone: "Everyone",
} as const;
export type Showing = keyof typeof showing;

/** The relationships of a person on a day: `now`, and those that are over. */
export function standing<L extends Link>(
	{ relationships, lots }: Roster<L>,
	personId: string,
	day: string,
) {
	const used = (row: L) =>
		lots.some((lot) => lot.id === row.propertyId && lot.status === "active");
	const ended = (row: L) => !!row.endsOn && row.endsOn <= day;
	const own = relationships.filter((row) => row.personId === personId);
	const begun = own.filter((row) => !!row.startsOn && row.startsOn <= day);
	const current = begun.filter((row) => !ended(row) && used(row));
	return {
		now: current.length ? current : undefined,
		past: own
			.filter((row) => ended(row) || (begun.includes(row) && !used(row)))
			.sort((a, b) => (b.endsOn ?? "").localeCompare(a.endsOn ?? "")),
	};
}
/** Somebody without any relationship so far is neither current nor former. */
export const shows = (
	who: Showing,
	{ now, past }: ReturnType<typeof standing>,
) => who === "everyone" || (who === "current" ? !!now : !now && !!past.length);

const year = (date: string | null) => date?.slice(0, 4);
/** What a former person was, where and when. */
export function formerText(row: Link, home: string | undefined) {
	const [from, to] = [year(row.startsOn), year(row.endsOn)];
	const when = from && to && from !== to ? `${from} to ${to}` : (to ?? from);
	return [`Former ${capacities[row.role].toLowerCase()}`, home, when]
		.filter(Boolean)
		.join(" · ");
}
