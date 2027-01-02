import type { Action } from "./permissions";

export const areas = [
	"Homes and people",
	"Accounting and billing",
	"Vendors and bills",
	"Shared mail",
	"Documents",
	"Website and announcements",
	"Meetings and checklists",
	"Voting",
	"Legal matters",
	"Forms and closings",
	"Records and migration",
	"Accounts and operations",
] as const;
export type Area = (typeof areas)[number];

// Every action in plain words. The type makes a new action ask for its words.
const rights: Record<Action, readonly [Area, string]> = {
	"properties.view": [areas[0], "See homes, people and ownership"],
	"properties.correct": [areas[0], "Change homes, people and relationships"],
	"properties.invite": [areas[0], "Invite residents"],
	"properties.approve": [areas[0], "Approve residents"],
	"properties.transfer": [areas[0], "Record sales and ownership changes"],
	"home.view": [areas[0], "See the own home"],
	"accounting.view": [areas[1], "See the accounts, invoices and payments"],
	"accounting.export": [areas[1], "Export reports and statements"],
	"accounting.post": [areas[1], "Record entries, invoices and payments"],
	"accounting.correct": [areas[1], "Correct and reverse entries"],
	"accounting.approve": [areas[1], "Approve bills, penalties and the close"],
	"accounting.send": [areas[1], "Send invoices and receipts"],
	"accounting.publish": [areas[1], "Publish financial reports"],
	"vendors.view": [areas[2], "See vendors"],
	"vendors.correct": [areas[2], "Change vendors"],
	"vendors.private": [areas[2], "See tax and payment details of vendors"],
	"vendors.approve": [areas[2], "Select proposals"],
	"payables.view": [areas[2], "See bills to pay"],
	"payables.draft": [areas[2], "Enter bills"],
	"payables.pay": [areas[2], "Record payments of bills"],
	"mailbox.view": [areas[3], "Read and assign messages"],
	"mailbox.reply": [areas[3], "Reply"],
	"mailbox.send": [areas[3], "Send and forward messages"],
	"mailbox.manage": [areas[3], "Manage the mailbox"],
	"mailbox.export": [areas[3], "Export the mailbox"],
	"correspondence.view": [areas[3], "See mail and calls linked to a record"],
	"correspondence.manage": [areas[3], "Link mail and log calls"],
	"documents.view": [areas[4], "Read documents (on the board, all of them)"],
	"documents.correct": [areas[4], "Add documents and versions"],
	"documents.publish": [areas[4], "Approve and release documents"],
	"documents.export": [areas[4], "Export the document index"],
	"site.view": [areas[5], "See the public website"],
	"site.publish": [areas[5], "Edit and publish the website"],
	"announcements.manage": [areas[5], "Write notices"],
	"announcements.publish": [areas[5], "Publish notices"],
	"announcements.send": [areas[5], "Send notices"],
	"announcements.policy": [areas[5], "Set the rules for notices"],
	"meetings.view": [areas[6], "See members’ meetings"],
	"meetings.manage": [areas[6], "Prepare meetings and minutes"],
	"meetings.approve": [areas[6], "Approve meetings and minutes"],
	"checklists.manage": [areas[6], "Manage checklists"],
	"checklists.work": [areas[6], "Work on assigned tasks"],
	"voting.manage": [areas[7], "Draft votes"],
	"voting.register": [
		areas[7],
		"Keep the register of voters and ballots, and export the voter list",
	],
	"voting.approve": [areas[7], "Approve, close and void votes"],
	"voting.observe": [areas[7], "Follow turnout"],
	"voting.count": [
		areas[7],
		"Count ballots, or enter the tellers’ certificate",
	],
	"voting.certify": [
		areas[7],
		"Certify results, and confirm a certificate or a tie decision",
	],
	"voting.board": [areas[7], "Vote as a board member"],
	"voting.cast": [areas[7], "Cast the vote of a home"],
	"voting.proxy": [areas[7], "Act as a proxy"],
	"matters.view": [areas[8], "See matters"],
	"matters.manage": [areas[8], "Open and manage matters"],
	"forms.manage": [areas[9], "Build and publish forms"],
	"forms.assign": [areas[9], "Assign submissions"],
	"forms.review": [areas[9], "Review submissions"],
	"forms.decide": [areas[9], "Decide submissions"],
	"forms.export": [areas[9], "Export submissions"],
	"forms.submit": [areas[9], "Submit forms"],
	"closings.prepare": [areas[9], "Prepare closing statements"],
	"closings.verify": [areas[9], "Verify closing statements"],
	"closings.release": [areas[9], "Release closing statements"],
	"custody.export": [areas[10], "Export records for a handover"],
	"custody.manage": [areas[10], "Manage records custody"],
	"migration.manage": [areas[10], "Import old records"],
	"access.manage": [
		areas[11],
		"Manage offices, access, security and settings (superuser)",
	],
	"accounts.view": [areas[11], "See accounts and how people sign in"],
	"accounts.invite": [areas[11], "Send invitations again"],
	"accounts.reset": [
		areas[11],
		"Send messages to sign in with or to choose a password",
	],
	"accounts.address": [areas[11], "Start a change of address"],
	"accounts.sessions": [areas[11], "Sign people out everywhere"],
	"accounts.close": [areas[11], "Close and reopen accounts"],
	"accounts.settings": [areas[11], "Manage the personal settings of others"],
	"account.recover": [areas[11], "Recover accounts"],
	"operations.view": [areas[11], "See the state of the installation"],
	"operations.manage": [areas[11], "Operate the installation"],
};
export const rightName = (action: string) =>
	rights[action as Action]?.[1] ?? "Right of an earlier version";
const listed = (actions: Action[], type: "conjunction" | "disjunction") =>
	new Intl.ListFormat("en", { type }).format(
		actions.map((action) => `“${rightName(action)}”`),
	);
/** Why a screen or a change is refused, for somebody who may hold it elsewhere. */
export const needsRight = (...actions: Action[]) =>
	`This needs the right ${listed(actions, "disjunction")}. A superuser can give it to you under Offices and access.`;
/** The same for something that takes all of these rights together. */
export const needsRights = (what: string, actions: Action[]) =>
	actions.length === 1
		? `${what} needs the right ${listed(actions, "conjunction")}. A superuser can give it to you under Offices and access.`
		: `${what} needs the rights ${listed(actions, "conjunction")}. A superuser can give them to you under Offices and access.`;
export const rightArea = (action: string) =>
	rights[action as Action]?.[0] ?? areas[11];
// The documentation uses the keys, so a search also finds "accounting.post".
export const rightWords = (action: string) =>
	`${rightArea(action)} ${rightName(action)} ${action.replace(".", " ")}`;
export function byArea<T>(rows: readonly T[], action: (row: T) => string) {
	return areas.flatMap((area) => {
		const own = rows.filter((row) => rightArea(action(row)) === area);
		return own.length ? [{ area, rows: own }] : [];
	});
}
