import { type Action, actions } from "./permissions";
import { needsRight } from "./rights";

const starting = (area: string) =>
	actions.filter((action) => action.startsWith(`${area}.`));
// The rights that open a screen: one from every group. The server decides with
// its own queries. This fills the menu and names what is missing.
const screens: Record<string, Action[][]> = {
	"/app/properties": [["properties.view"]],
	"/app/ownership": [["properties.view"]],
	// Access to a home, and changes of contact details.
	"/app/approvals": [
		["properties.approve", "properties.correct"],
		["properties.view"],
	],
	"/app/accounting": [["accounting.view"]],
	"/app/billing": [["accounting.view"]],
	// Who may approve which amount is a decision about access. Whoever manages
	// access sets it here, without the right to see vendors.
	"/app/vendors": [["vendors.view", "access.manage"]],
	"/app/inbox": [["mailbox.view", ...starting("mailbox")]],
	"/app/migration": [["migration.manage"], ["properties.view"]],
	"/app/export": [starting("custody")],
	"/app/operations": [
		["operations.view", "operations.manage", "access.manage"],
	],
	"/app/access": [["access.manage"]],
	"/app/accounts": [["accounts.view", "access.manage"]],
	"/app/website": [["site.publish"]],
	"/app/voting": [["voting.observe", ...starting("voting")]],
	"/app/announcements": [starting("announcements")],
};
// The address of a record is below that of its screen.
const screenOf = (path: string) => path.split("/").slice(0, 3).join("/");
/** The rights that open a screen: one of every group. */
export const screenNeeds = (path: string) => screens[screenOf(path)] ?? [];
/** What to tell somebody who may not open this screen, or null. */
export function screenRefusal(path: string, held: readonly string[]) {
	const missing = screens[screenOf(path)]?.find(
		(group) => !group.some((action) => held.includes(action)),
	);
	// The first right of a group is the one that reads.
	return missing ? needsRight(missing[0]) : null;
}
