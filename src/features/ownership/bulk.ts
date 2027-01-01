import type { TitleChoice } from "../migration/public-model";
import type { Correction, Former } from "./chain";
import { isOrganization, isTrust } from "./names";

export const kindOf = (name: string) =>
	isTrust(name) ? "trust" : isOrganization(name) ? "entity" : "individual";
type Home = {
	id: string;
	// The newest deed names other owners than the roster.
	pending: boolean;
	unclear: boolean;
	questions: readonly unknown[];
	last: { id: string } | null;
	former: readonly (Former & { like: readonly unknown[] })[];
	corrections: readonly Correction[];
};
// What a home adds when many are included at once: former owners and the first
// days a deed supports. Undefined when a person has to decide, which is every
// time the present owners, their names or the order of the deeds are open.
export function history(home: Home): TitleChoice | undefined {
	const { last, former, corrections } = home;
	if (
		!last ||
		home.pending ||
		home.unclear ||
		home.questions.length ||
		former.some((f) => f.like.length) ||
		!(former.length + corrections.length)
	)
		return;
	return {
		home: home.id,
		transfer: last.id,
		bulk: true,
		ends: [],
		starts: [],
		past: former.map(({ name, on, transfer, until, left }) => ({
			name,
			on,
			transfer,
			until,
			left,
			kind: kindOf(name),
			match: null,
		})),
		corrected: corrections.map(({ link, on, transfer }) => ({
			link,
			on,
			transfer,
		})),
	};
}
