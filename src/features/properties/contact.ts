// How a person likes to be reached for an ordinary question.
export const contactLabels = {
	email: "Email",
	postal: "Paper mail",
	phone: "Phone call",
	text: "Text message",
	mobile: "Phone call or text message",
};
export type ContactWay = keyof typeof contactLabels;
export const contactWays = [
	"email",
	"postal",
	"phone",
	"text",
	"mobile",
] as const;
