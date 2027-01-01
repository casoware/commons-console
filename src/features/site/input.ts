import { z } from "zod";
import { feePolicy } from "../forms/fee";
import { route } from "../forms/review-input";

export const sections = {
	home: "Home",
	news: "News",
	faq: "FAQ",
	contact: "Board contacts",
	closing: "Closing information",
	urgent: "Urgent alert",
	form: "Form",
} as const;
export const audiences = {
	public: "Public",
	signed: "Signed-in accounts",
	owner: "Owners",
	resident: "Residents",
	board: "Board",
	committee: "Committee",
	officer: "Officers",
} as const;
export const fields = {
	section: "Section heading",
	instruction: "Instructions",
	text: "Short text",
	paragraph: "Long text",
	email: "Email",
	phone: "Phone",
	number: "Number",
	money: "Money",
	date: "Date",
	select: "Single choice",
	checkbox: "Checkbox",
	file: "Upload",
	acknowledge: "Acknowledgment",
	signature: "Typed signature",
	property: "Approved property",
} as const;
export type Section = keyof typeof sections;
export type Audience = keyof typeof audiences;
export type FieldType = keyof typeof fields;
function text(length: number) {
	return z
		.string()
		.trim()
		.max(length)
		.refine((value) => !value.includes("\u0000"));
}
const key = z.uuid();
const field = z.strictObject({
	id: key,
	type: z.enum(Object.keys(fields) as FieldType[]),
	label: text(1000).refine(Boolean),
	required: z.boolean(),
	choices: z.array(text(100).refine(Boolean)).max(40),
	when: z
		.strictObject({ field: key, equals: text(100).refine(Boolean) })
		.nullable(),
});
export type Field = z.infer<typeof field>;
export function conditionalValues(field: Field) {
	return field.type === "select"
		? field.choices
		: field.type === "checkbox"
			? ["Yes", "No"]
			: [];
}
export const structural = (type: FieldType) =>
	type === "section" || type === "instruction";
export function visible(field: Field, answers: Map<string, string>) {
	return !field.when || answers.get(field.when.field) === field.when.equals;
}
export const minute = z.union([z.iso.datetime(), z.literal("")]);
export const content = z
	.strictObject({
		section: z.enum(Object.keys(sections) as Section[]),
		audience: z.enum(Object.keys(audiences) as Audience[]),
		title: text(160).refine(Boolean),
		body: text(12000),
		startsAt: minute,
		endsAt: minute,
		email: z.union([z.email().max(254), z.literal("")]),
		fee: feePolicy.nullable().optional(),
		fields: z.array(field).max(80),
		route: route.optional(),
		notify: z.array(z.string().min(1).max(128)).max(50).default([]),
		template: z
			.enum([
				"contact",
				"registration",
				"correction",
				"consent",
				"closing",
				"modification",
				"complaint",
				"service",
				"reimbursement",
				"nomination",
				"volunteer",
				"survey",
			])
			.optional(),
	})
	.superRefine((value, ctx) => {
		const error = (message: string) =>
			ctx.addIssue({ code: "custom", message });
		if (
			value.startsAt &&
			value.endsAt &&
			Date.parse(value.startsAt) >= Date.parse(value.endsAt)
		)
			error("Closing time must follow opening time.");
		if (value.section === "urgent" && !value.endsAt)
			error("Set an expiry for the urgent alert.");
		if (value.email && value.section !== "contact")
			error("Only board contacts may include a public email.");
		if (value.section !== "form") {
			if (value.template || value.route || value.fee || value.notify.length)
				error("Invalid form configuration.");
			if (value.fields.length || value.audience !== "public" || !value.body)
				error("Provide public page content.");
			return;
		}
		if (!value.fields.some((f) => !structural(f.type)))
			error("Add at least one response field.");
		if (
			value.fee?.units &&
			!value.fields.some(
				(f) =>
					f.required &&
					!f.when &&
					f.type === "number" &&
					f.id === value.fee?.units,
			)
		)
			error("Choose a required number field for the fee.");
		if (
			value.fee &&
			value.template !== "closing" &&
			["delivery", "both"].includes(value.fee.unlock)
		)
			error("Delivery is available for closing requests only.");
		const prior = new Map<string, Field>();
		for (const f of value.fields) {
			if (prior.has(f.id)) error("Duplicate field.");
			if (
				f.type === "select"
					? f.choices.length < 2 || new Set(f.choices).size !== f.choices.length
					: f.choices.length > 0
			)
				error("Provide at least two different choices.");
			if (f.when) {
				const previous = prior.get(f.when.field);
				if (!previous || !conditionalValues(previous).includes(f.when.equals))
					error("Select an earlier choice or checkbox condition.");
			}
			if (f.type === "property" && value.audience === "public" && f.required)
				error("Public visitors cannot supply a required approved property.");
			prior.set(f.id, f);
		}
	});
export type Content = z.infer<typeof content>;
export const edit = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("save"),
		previous: key.optional(),
		content,
	}),
	z.strictObject({
		action: z.enum(["review", "publish", "withdraw"]),
		id: key,
	}),
]);
export type Edit = z.input<typeof edit>;
