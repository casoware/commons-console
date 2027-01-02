import { z } from "zod";

const id = z.uuid(),
	ref = id.or(z.literal("")),
	line = z
		.string()
		.trim()
		.min(1)
		.max(180)
		.regex(/^[^\r\n]+$/),
	body = z.string().trim().min(1).max(12000);
const at = z.iso.datetime().transform((s) => new Date(s));
const assignment = { officeId: ref, dueOn: z.iso.date().or(z.literal("")) };
const version = { id, revision: z.int().positive() };
const kind = z.enum(["annual", "special", "board", "committee"]);
const audience = z.enum(["public", "members", "board", "committee", "officer"]);
export const topics = [
	"Dues",
	"Budget",
	"Meeting notices",
	"Elections",
	"Filings",
	"Renewals",
	"Handover",
	"Address for legal papers",
];
export const states = ["open", "in progress", "blocked", "complete"] as const;
export const change = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("schedule"),
		existing: z.strictObject(version).optional(),
		kind,
		title: line,
		audience,
		location: z.string().trim().max(300),
		remoteUrl: z
			.url({ protocol: /^https$/ })
			.max(1000)
			.or(z.literal("")),
		startsAt: at,
		endsAt: at,
		remindAt: at.or(z.literal("")),
		agenda: body,
		sendNotice: z.boolean().default(false),
		evidenceId: ref,
	}),
	z.strictObject({
		action: z.enum(["approve", "cancel"]),
		...version,
	}),
	z.strictObject({
		action: z.literal("approveMinutes"),
		...version,
		recordRevision: z.int().positive(),
	}),
	z.strictObject({ action: z.literal("minutes"), ...version, minutes: body }),
	z.strictObject({
		action: z.literal("attend"),
		...version,
		name: line,
		method: z.enum(["in person", "remote"]),
	}),
	z.strictObject({
		action: z.literal("resolve"),
		...version,
		title: line,
		decision: z.enum(["adopted", "rejected", "deferred"]),
		rationale: body,
	}),
	z.strictObject({
		action: z.literal("conflict"),
		...version,
		attendanceId: id,
		resolutionId: ref,
		reason: body,
		recused: z.boolean(),
	}),
	z.strictObject({
		action: z.literal("task"),
		...version,
		title: line,
		...assignment,
	}),
	z.strictObject({
		action: z.literal("cycle"),
		year: z.int().min(1900).max(9999),
	}),
	z.strictObject({
		action: z.literal("progress"),
		...version,
		status: z.enum(states),
		assignment: z.strictObject(assignment).optional(),
		note: body,
		evidenceId: ref,
	}),
]);
export type Change = z.input<typeof change>;
