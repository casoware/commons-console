import { z } from "zod";
import { createMailbox } from "../mail/input";

export const roles = [
	"administrator",
	"board",
	"owner",
	"resident",
	"accountant",
	"officer",
	"committee",
	"visitor",
] as const;
export const actions = [
	"access.manage",
	"account.recover",
	"operations.view",
	"operations.manage",
	"properties.view",
	"migration.manage",
	"custody.export",
	"custody.manage",
	"mailbox.export",
	"properties.correct",
	"properties.invite",
	"properties.approve",
	"properties.transfer",
	"accounting.view",
	"accounting.export",
	"accounting.correct",
	"accounting.post",
	"accounting.approve",
	"accounting.send",
	"accounting.publish",
	"vendors.view",
	"vendors.correct",
	"vendors.approve",
	"vendors.private",
	"payables.view",
	"payables.draft",
	"payables.pay",
	"mailbox.view",
	"correspondence.view",
	"correspondence.manage",
	"mailbox.reply",
	"mailbox.send",
	"mailbox.manage",
	"documents.view",
	"documents.publish",
	"documents.export",
	"documents.correct",
	"site.publish",
	"announcements.manage",
	"announcements.publish",
	"announcements.send",
	"announcements.policy",
	"voting.manage",
	"voting.approve",
	"voting.register",
	"voting.cast",
	"voting.proxy",
	"voting.observe",
	"voting.count",
	"voting.certify",
	"voting.board",
	"meetings.manage",
	"meetings.approve",
	"meetings.view",
	"checklists.manage",
	"checklists.work",
	"matters.view",
	"matters.manage",
	"forms.manage",
	"closings.verify",
	"closings.prepare",
	"closings.release",
	"forms.assign",
	"forms.review",
	"forms.decide",
	"forms.export",
	"forms.submit",
	"site.view",
	"home.view",
] as const;

export type Role = (typeof roles)[number];
export type Action = (typeof actions)[number];

export function allowed(role: Role, action: Action) {
	if (role === "visitor") return action === "site.view";
	if (role === "owner" || role === "resident")
		return (
			action === "home.view" ||
			action === "documents.view" ||
			action === "voting.cast" ||
			action === "voting.proxy" ||
			action === "meetings.view" ||
			action === "forms.submit"
		);
	if (role === "accountant")
		return (
			action === "accounting.view" ||
			action === "accounting.export" ||
			action === "custody.export" ||
			action === "vendors.view" ||
			action === "payables.view"
		);
	if (action === "custody.manage")
		return role === "board" || role === "administrator";
	if (action === "account.recover" || action.startsWith("operations."))
		return role === "administrator" || role === "board";
	// Legal matters name people and debts. Committees do not see them.
	if (action.startsWith("matters.") && role === "committee") return false;
	if (action === "voting.board") return role === "board";
	if (action === "voting.cast" || action === "voting.proxy") return false;
	if (action === "access.manage") return role === "administrator";
	return action !== "site.view" && action !== "home.view";
}
const id = z.string().trim().min(1).max(128);
const date = z.iso.datetime();
const interval = { startsAt: date.optional(), endsAt: date };
const officeId = z.uuid(),
	userId = id;
export const accountantActions = actions.filter((a) =>
	allowed("accountant", a),
);
// A person confirmed that the address may be one that several people read.
export const confirmedShared = z.literal("on").optional();
export const change = z.discriminatedUnion("kind", [
	createMailbox,
	z.strictObject({
		kind: z.literal("office"),
		title: z.string().trim().min(1).max(80),
		type: z.enum(["officer", "committee"]),
	}),
	z.strictObject({ kind: z.literal("term"), officeId, userId, ...interval }),
	z.strictObject({
		kind: z.literal("delegate"),
		termId: z.uuid(),
		grantId: z.uuid(),
		userId,
		...interval,
	}),
	z.strictObject({
		kind: z.literal("grant"),
		role: z.enum(roles),
		action: z.enum(actions),
		officeId: officeId.optional(),
		userId: userId.optional(),
		propertyId: z.uuid().optional(),
		mailboxId: z.uuid().optional(),
		startsAt: date.optional(),
		endsAt: date.optional(),
	}),
	// A person without a home: an accountant, or the holder of a position such
	// as a manager or an attorney. Always dated.
	z
		.strictObject({
			kind: z.literal("invite"),
			name: z.string().trim().min(1).max(120),
			email: z.email().max(254).toLowerCase(),
			officeId: officeId.optional(),
			actions: z.array(z.enum(accountantActions)).max(20).default([]),
			shared: confirmedShared,
			...interval,
		})
		.refine((x) => !!x.officeId !== x.actions.length > 0),
	z.strictObject({
		kind: z.literal("remind"),
		userId,
		shared: confirmedShared,
	}),
	z.strictObject({
		kind: z.literal("revoke"),
		subject: z.enum(["grant", "term", "delegate"]),
		id: z.uuid(),
	}),
]);
export type Change = z.infer<typeof change>;
export function grantError(input: Extract<Change, { kind: "grant" }>) {
	const { role, action, propertyId, mailboxId, officeId, userId } = input;
	if (!allowed(role, action)) return "Select an action allowed for this role.";
	const office = role === "officer" || role === "committee";
	if (office !== !!officeId || (!office && role !== "visitor") !== !!userId)
		return "Choose a matching account or office.";
	const scoped = role === "owner" || role === "resident";
	if (scoped && !propertyId) return "Select a property.";
	if (propertyId && !action.startsWith("properties.") && !scoped)
		return "This action cannot be limited to a property.";
	if (!!mailboxId !== action.startsWith("mailbox."))
		return "Mailbox actions require one mailbox ID.";
	if (action === "access.manage" && input.endsAt)
		return "Transfer administrator access explicitly.";
	if (role === "board" && !input.endsAt)
		return "Set the end of the board term.";
	return null;
}
