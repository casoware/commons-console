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
	// Help with the account of somebody else. Whoever holds these for the
	// association is an Administrator, one level below the superuser.
	"accounts.view",
	"accounts.invite",
	"accounts.reset",
	"accounts.address",
	"accounts.sessions",
	"accounts.close",
	"accounts.settings",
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
	// Given to a person by name, never to an office.
	if (action === "access.manage" || action.startsWith("accounts."))
		return role === "administrator";
	return action !== "site.view" && action !== "home.view";
}
const id = z.string().trim().min(1).max(128);
const date = z.iso.datetime();
const officeId = z.uuid(),
	userId = id;
// The expected end of a term asks for a decision and ends nothing. `replaces`
// names the term that ends when this one starts.
const appointment = {
	startsAt: date.optional(),
	expectedEnd: date,
	replaces: z.uuid().optional(),
};
export const accountantActions = actions.filter((a) =>
	allowed("accountant", a),
);
// A person confirmed that the address may be one that several people read.
export const confirmedShared = z.literal("on").optional();
export const change = z.discriminatedUnion("kind", [
	createMailbox,
	// Deletes one that was never used.
	z.strictObject({ kind: z.literal("retire"), mailboxId: z.uuid() }),
	z.strictObject({ kind: z.literal("restore"), mailboxId: z.uuid() }),
	z.strictObject({
		kind: z.literal("office"),
		title: z.string().trim().min(1).max(80),
		type: z.enum(["officer", "committee"]),
	}),
	z.strictObject({ kind: z.literal("term"), officeId, userId, ...appointment }),
	z.strictObject({
		kind: z.literal("extend"),
		termId: z.uuid(),
		expectedEnd: date,
	}),
	z.strictObject({
		kind: z.literal("delegate"),
		termId: z.uuid(),
		grantId: z.uuid(),
		userId,
		startsAt: date.optional(),
		endsAt: date,
	}),
	z.strictObject({
		kind: z.literal("grant"),
		role: z.enum(roles),
		// Of one scope. Mailbox actions are granted for one mailbox at a time.
		actions: z.array(z.enum(actions)).min(1).max(actions.length),
		officeId: officeId.optional(),
		userId: userId.optional(),
		propertyId: z.uuid().optional(),
		mailboxId: z.uuid().optional(),
		startsAt: date.optional(),
		// Chosen on purpose: the right stops by itself then.
		endsAt: date.optional(),
		// Of a board term, held personally.
		expectedEnd: date.optional(),
	}),
	// Rights whose expected end asks for a decision. Without an end, "end" is now.
	z.strictObject({
		kind: z.literal("review"),
		ids: z.array(z.uuid()).min(1).max(500),
		decision: z.enum(["keep", "end"]),
		expectedEnd: date.optional(),
		endsAt: date.optional(),
	}),
	// A person without a home: an accountant, or the holder of a position such
	// as a manager or an attorney.
	z
		.strictObject({
			kind: z.literal("invite"),
			name: z.string().trim().min(1).max(120),
			email: z.email().max(254).toLowerCase(),
			officeId: officeId.optional(),
			actions: z.array(z.enum(accountantActions)).max(20).default([]),
			shared: confirmedShared,
			...appointment,
			expectedEnd: date.optional(),
			endsAt: date.optional(),
		})
		.refine((x) => !!x.officeId !== x.actions.length > 0)
		// A position comes with a term, a right of a person with an end or none.
		.refine((x) =>
			x.officeId ? !!x.expectedEnd && !x.endsAt : !x.expectedEnd && !x.replaces,
		),
	// The preset for a person: makes somebody an Administrator, or ends it.
	z.strictObject({
		kind: z.literal("level"),
		userId,
		administrator: z.boolean(),
	}),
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
type Grant = Extract<Change, { kind: "grant" }>;
export function grantError({ actions: chosen, ...input }: Grant) {
	for (const action of chosen) {
		const issue = actionError({ ...input, action });
		if (issue) return issue;
	}
	return null;
}
// What nobody may grant, with or without a preset.
export function actionError(
	input: Omit<Grant, "actions"> & { action: Action },
) {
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
		return "Grant mailbox actions on their own, for one mailbox.";
	// The preset gives these together, so an Administrator is always a whole one.
	if (action.startsWith("accounts."))
		return "Make this person an Administrator under Accounts. That gives all of it together.";
	if (action === "access.manage" && input.endsAt)
		return "A superuser has no end date. Make somebody else superuser first, then end this one.";
	if (role === "board" && !input.expectedEnd && !input.endsAt)
		return "Set the expected end of the board term.";
	if (role !== "board" && input.expectedEnd)
		return "Only a board term has an expected end. A right lasts until somebody ends it.";
	return null;
}

// A named set of rights for an office. It holds no right until somebody applies
// it to an office.
export const preset = z
	.strictObject({
		name: z.string().trim().min(1).max(80),
		kind: z.enum(["officer", "committee"]),
		actions: z.array(z.enum(actions)).min(1).max(actions.length),
	})
	.refine((x) => x.actions.every((action) => allowed(x.kind, action)));
// The tellers' certificate of a secret ballot is entered by one person and
// confirmed by another. One set of rights must not hand out both.
export const presetError = (set: readonly string[]) =>
	set.includes("voting.count") && set.includes("voting.certify")
		? "One person enters the tellers’ certificate and another confirms it. Leave out the right to count or the right to certify."
		: null;
export const presetChange = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("add"), preset }),
	z.strictObject({
		kind: z.literal("edit"),
		id: z.uuid(),
		revision: z.int().positive(),
		preset,
	}),
	z.strictObject({
		kind: z.literal("remove"),
		id: z.uuid(),
		revision: z.int().positive(),
	}),
]);
export const presetUse = z.strictObject({
	presetId: z.uuid(),
	officeId,
	mailboxIds: z.array(z.uuid()).max(50).default([]),
	startsAt: date.optional(),
	endsAt: date.optional(),
	// Also end what the office holds and the preset does not have.
	replace: z.boolean().default(false),
});
export const presetApply = presetUse.extend({
	// Of the review. Anything that changed since needs another look.
	digest: z.string().length(64),
});
export type PresetChange = z.infer<typeof presetChange>;
export type PresetUse = z.infer<typeof presetUse>;
