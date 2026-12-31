import type { Field, FieldType } from "../site/input";

type Prompt = [
	type: FieldType,
	label: string,
	required?: boolean,
	choices?: string[],
];
type Template = {
	key: string;
	title: string;
	instructions: string;
	prompts: Prompt[];
};
const name: Prompt = ["text", "Full name", true];
const home: Prompt = ["property", "Approved home"];
const address: Prompt = ["text", "Property address", true];
const proof: Prompt = ["file", "Supporting document"];
export const templates: Template[] = [
	{
		key: "contact",
		title: "Contact the board",
		instructions: "Send a question or a comment to the board.",
		prompts: [name, ["text", "Subject", true], ["paragraph", "Message", true]],
	},
	{
		key: "registration",
		title: "New owner registration",
		instructions:
			"Registration requests require a separate ownership and access review.",
		prompts: [
			name,
			address,
			["date", "Closing date", true],
			["paragraph", "Mailing address", true],
			["phone", "Phone"],
			proof,
		],
	},
	{
		key: "correction",
		title: "Contact correction",
		instructions: "Request changes to contact details only.",
		prompts: [
			name,
			home,
			["paragraph", "Details to correct", true],
			["paragraph", "Corrected information", true],
		],
	},
	{
		key: "consent",
		title: "Electronic notice preference",
		instructions:
			"Describe the notices covered and how to withdraw consent before publishing this form.",
		prompts: [
			name,
			home,
			["email", "Notice email", true],
			["select", "Request", true, ["Give consent", "Withdraw consent"]],
			["signature", "Typed signature", true],
		],
	},
	{
		key: "closing",
		title: "Closing information request",
		instructions:
			"Include your authority to request records. A statement request does not transfer ownership.",
		prompts: [
			name,
			address,
			["text", "Firm and capacity", true],
			["date", "Statement as of", true],
			["date", "Expected closing"],
			["file", "Evidence of authority", true],
			["paragraph", "Records requested", true],
		],
	},
	{
		key: "modification",
		title: "Property modification request",
		instructions: "Describe the proposed change and attach supporting plans.",
		prompts: [
			name,
			home,
			["paragraph", "Work proposed", true],
			["date", "Proposed start"],
			["file", "Plans or photographs"],
		],
	},
	{
		key: "complaint",
		title: "Complaint",
		instructions: "Provide relevant facts and dates.",
		prompts: [
			name,
			["date", "Incident date"],
			["text", "Location"],
			["paragraph", "What happened?", true],
			proof,
		],
	},
	{
		key: "service",
		title: "Service issue",
		instructions: "Identify the issue and its location.",
		prompts: [
			name,
			["text", "Location", true],
			["paragraph", "Issue", true],
			["phone", "Phone"],
			proof,
		],
	},
	{
		key: "reimbursement",
		title: "Reimbursement request",
		instructions: "Describe the expense and attach your receipt.",
		prompts: [
			name,
			["date", "Expense date", true],
			["money", "Amount in dollars", true],
			["paragraph", "Purpose", true],
			["file", "Receipt", true],
		],
	},
	{
		key: "nomination",
		title: "Board nomination",
		instructions:
			"Submit a nomination for review. This form does not cast a vote.",
		prompts: [
			name,
			["text", "Nominee", true],
			["paragraph", "Candidate statement"],
			["acknowledge", "I have the nominee’s permission.", true],
		],
	},
	{
		key: "volunteer",
		title: "Volunteer interest",
		instructions: "Share your availability and interests.",
		prompts: [
			name,
			["paragraph", "Interests", true],
			["text", "Availability"],
			["phone", "Phone"],
		],
	},
	{
		key: "survey",
		title: "Advisory survey",
		instructions:
			"Responses are advisory only. Binding decisions require the separate voting process.",
		prompts: [
			[
				"select",
				"Your preference",
				true,
				["Support", "Oppose", "No preference"],
			],
			["paragraph", "Comments"],
		],
	},
];
export function templateFields(template: Template): Field[] {
	return template.prompts.map(
		([type, label, required = false, choices = []]) => ({
			id: crypto.randomUUID(),
			type,
			label,
			required,
			choices: [...choices],
			when: null,
		}),
	);
}
