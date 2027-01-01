import type { Action } from "./permissions";

export type ResidentRole = "owner" | "resident";
export type StandardRight = { role: ResidentRole; action: Action };
type Relationship = { role: string; residence: string };

export const rightLabels: Partial<Record<Action, string>> = {
	"home.view": "Home",
	"documents.view": "Member documents",
	"meetings.view": "Members' meetings",
	"forms.submit": "Forms",
	"voting.cast": "The home's vote",
	"voting.proxy": "Proxies",
};
const right = (role: ResidentRole, ...actions: Action[]): StandardRight[] =>
	actions.map((action) => ({ role, action }));

// The rights that come with an approved relationship to one home. The voting
// register still decides who may vote, and billing still checks for an owner or
// representative. Forms match the grant's role to the form's audience, so a
// person who belongs to both audiences holds the right once for each.
export function standardRights({
	role,
	residence,
}: Relationship): StandardRight[] {
	const association: Action[] = [
		"home.view",
		"documents.view",
		"meetings.view",
		"forms.submit",
		"voting.cast",
		"voting.proxy",
	];
	switch (role) {
		case "owner":
			return [
				...right("owner", ...association),
				...(residence === "absentee" ? [] : right("resident", "forms.submit")),
			];
		// A representative acts for the owner and is recorded as a resident.
		case "representative":
			return [
				...right("resident", ...association),
				...right("owner", "forms.submit"),
			];
		case "tenant":
		case "occupant":
			return right("resident", "home.view", "documents.view", "forms.submit");
		default:
			return [];
	}
}
export const sameRight = (
	a: { role: string; action: string },
	b: { role: string; action: string },
) => a.role === b.role && a.action === b.action;
