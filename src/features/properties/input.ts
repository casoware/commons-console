import { z } from "zod";
import { contactWays } from "./contact";

const day = z.iso.date().refine((value) => !value.startsWith("0000"));
const required = (max: number) =>
	z
		.string()
		.trim()
		.min(1)
		.max(max)
		.refine((value) => !value.includes("\u0000"));
const blank = (max: number) =>
	z
		.string()
		.trim()
		.max(max)
		.refine((value) => !value.includes("\u0000"))
		.transform((value) => value || null);
const optionalId = z
	.union([z.uuid(), z.literal("")])
	.transform((value) => value || null);
const address = {
	streetAddress: required(500),
	mailingAddress: blank(500),
	section: blank(80),
	status: z.enum(["active", "inactive"]),
};
const contact = {
	email: z
		.union([z.email().max(254), z.literal("")])
		.transform((value) => value || null),
	phone: blank(50),
	mailingAddress: blank(500),
};
const revision = z.int().positive();
export const rosterInput = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("addProperty"),
		lotId: required(64),
		...address,
	}),
	z.strictObject({
		action: z.literal("editProperty"),
		propertyId: z.uuid(),
		revision,
		...address,
	}),
	z.strictObject({
		action: z.literal("correctLot"),
		propertyId: z.uuid(),
		revision,
		lotId: required(64),
		reason: required(500).refine((value) => !/\p{Cc}/u.test(value)),
	}),
	z.strictObject({
		action: z.literal("addPerson"),
		kind: z.enum(["individual", "trust", "entity"]),
		name: required(200),
		...contact,
	}),
	z.strictObject({
		action: z.literal("editContact"),
		personId: z.uuid(),
		revision,
		...contact,
	}),
	z.strictObject({
		action: z.literal("addRelationship"),
		propertyId: z.uuid(),
		role: z.enum(["owner", "representative", "tenant", "occupant", "vacancy"]),
		personId: optionalId,
		representsId: optionalId,
		residence: z.enum(["resident", "absentee", "unknown"]),
		startsOn: day,
		endsOn: z.union([day, z.literal("")]).transform((value) => value || null),
		documentVersionId: optionalId,
	}),
	z.strictObject({
		action: z.literal("endRelationship"),
		propertyId: z.uuid(),
		relationshipId: z.uuid(),
		endsOn: day,
	}),
	z.strictObject({
		action: z.literal("expectEnd"),
		propertyId: z.uuid(),
		relationshipId: z.uuid(),
		expectedEnd: z
			.union([day, z.literal("")])
			.transform((value) => value || null),
	}),
	z.strictObject({
		action: z.literal("addRecord"),
		propertyId: z.uuid(),
		relationshipId: optionalId,
		documentVersionId: optionalId,
		kind: z.enum(["evidence", "letter", "phone", "email", "meeting"]),
		summary: required(1000),
		occurredOn: day,
	}),
]);
export type RosterInput = z.input<typeof rosterInput>;
export type RosterChange = z.output<typeof rosterInput>;

const relationship = { relationshipId: z.uuid(), propertyId: z.uuid() };
const invite = { invitationId: z.uuid(), propertyId: z.uuid() };
const toggle = z
	.enum(["on", ""])
	.optional()
	.transform((value) => value === "on");
const personal = { personId: z.uuid(), revision };
export const householdInput = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("invite"),
		...relationship,
		expiresOn: day,
		shared: z.literal("on").optional(),
	}),
	z.strictObject({ action: z.literal("claim"), invitationId: z.uuid() }),
	z.strictObject({
		action: z.literal("decide"),
		...invite,
		decision: z.enum(["approve", "revoke"]),
	}),
	z.strictObject({
		action: z.literal("delivery"),
		...relationship,
		role: z.enum(["primary", "extra", "remove"]),
	}),
	z.strictObject({
		action: z.literal("choices"),
		...personal,
		previous: z.int().nonnegative(),
		postal: toggle,
		emailNotice: toggle,
		optionalNews: toggle,
		shareName: toggle,
		sharePhone: toggle,
		shareEmail: toggle,
		shareAddress: toggle,
		contactBy: z
			.enum([...contactWays, ""])
			.optional()
			.transform((value) => value || null),
		confirm: toggle,
	}),
	z.strictObject({
		action: z.literal("report"),
		...personal,
		channel: z.enum(["email", "postal"]),
		occurredOn: day,
	}),
	z.strictObject({
		action: z.literal("resolve"),
		personId: z.uuid(),
		issueId: z.uuid(),
	}),
	z.strictObject({ action: z.literal("request"), ...personal, ...contact }),
	z.strictObject({
		action: z.literal("review"),
		personId: z.uuid(),
		correctionId: z.uuid(),
		decision: z.enum(["accept", "reject"]),
	}),
]);
