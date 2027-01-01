import { z } from "zod";
import { categories } from "../documents/input";

// The public pages. Their addresses never change, so links keep working while
// an editor renames, reorders or hides a page in the menu.
export const pageList = [
	"home",
	"about",
	"news",
	"events",
	"documents",
	"resale",
	"contact",
] as const;
export type Page = (typeof pageList)[number];
export type MenuPage = Exclude<Page, "home">;
export const pagePaths = {
	home: "/",
	about: "/about",
	news: "/news",
	events: "/events",
	documents: "/documents",
	resale: "/resale",
	contact: "/contact",
} as const satisfies Record<Page, string>;
const menuPages = pageList.filter((page) => page !== "home") as MenuPage[];

// A photo after the browser resized it.
export const imageLimit = 3 * 1024 * 1024;
export const imageSide = 2400;

const text = (length: number) =>
	z
		.string()
		.trim()
		.max(length)
		.refine((value) => !value.includes("\u0000"));
const label = text(60).refine(Boolean, "Give each link a name.");
const heading = text(120);
const rich = text(12000);

// Parts of one drawing that ships with the application, as a view box.
export const scenes = {
	green: { name: "Neighborhood green", box: "0,0,640,320" },
	houses: { name: "Houses", box: "126,150,200,100" },
	hills: { name: "Rooftops and hills", box: "180,84,300,150" },
	path: { name: "Walking path", box: "190,225,160,80" },
	lamp: { name: "Lamp and bench", box: "318,232,150,75" },
} as const;
export type Scene = keyof typeof scenes;
const photo = z.strictObject({
	kind: z.literal("photo"),
	id: z.uuid(),
	alt: text(300).refine(Boolean, "Describe each photo in a few words."),
});
const picture = z
	.discriminatedUnion("kind", [
		z.strictObject({
			kind: z.literal("art"),
			scene: z.enum(Object.keys(scenes) as [Scene, ...Scene[]]),
		}),
		photo,
	])
	.nullable();
export type Picture = z.infer<typeof picture>;
export type Photo = z.infer<typeof photo>;

// Where a button goes: a page, a published form (by template or by the form
// itself), sign-in, the document search, or an outside address.
const target = z.union(
	[
		z.templateLiteral(["page:", z.enum(pageList)]),
		z.string().regex(/^form:[a-z0-9-]{1,40}$/),
		z.enum(["sign-in", "records"]),
		z.url({ protocol: /^https$/ }).max(1000),
	],
	"Choose where each button goes. An outside address starts with https://.",
);
const button = z.strictObject({ label, target });
export type Button = z.infer<typeof button>;
const buttons = z.array(button).max(4);

const base = { heading, half: z.boolean() };
const section = z.discriminatedUnion("kind", [
	z.strictObject({
		kind: z.literal("text"),
		...base,
		text: rich,
		picture,
		buttons,
	}),
	z.strictObject({
		kind: z.literal("cards"),
		...base,
		cards: z
			.array(
				z.strictObject({
					title: label,
					text: text(300),
					target,
				}),
			)
			.min(1, "Add at least one card.")
			.max(6),
	}),
	z.strictObject({
		kind: z.literal("photos"),
		...base,
		photos: z.array(photo).min(1, "Add at least one photo.").max(8),
	}),
	z.strictObject({
		kind: z.literal("news"),
		...base,
		count: z.int().min(1).max(20),
		full: z.boolean(),
	}),
	z.strictObject({
		kind: z.literal("events"),
		...base,
		when: z.enum(["upcoming", "past"]),
		count: z.int().min(1).max(20),
	}),
	z.strictObject({
		kind: z.literal("documents"),
		...base,
		text: rich,
		// No choice means every category.
		categories: z.array(z.enum(categories)).max(categories.length),
		count: z.int().min(1).max(20),
	}),
	z.strictObject({
		kind: z.literal("forms"),
		...base,
		text: rich,
		// Template names or form ids. No choice means every public form.
		forms: z.array(z.string().regex(/^[a-z0-9-]{1,40}$/)).max(20),
	}),
	z.strictObject({
		kind: z.literal("contact"),
		...base,
		text: rich,
		address: z.boolean(),
		email: z.boolean(),
		people: z.boolean(),
	}),
	z.strictObject({ kind: z.literal("questions"), ...base }),
	z.strictObject({ kind: z.literal("closing"), ...base }),
]);
export type Section = z.infer<typeof section>;
export type Kind = Section["kind"];
export const kinds: Record<Kind, { name: string; hint: string }> = {
	text: { name: "Text", hint: "Words with an optional picture and buttons" },
	cards: { name: "Link cards", hint: "Up to six short cards that lead on" },
	photos: { name: "Photos", hint: "Up to eight photos" },
	news: { name: "News list", hint: "Public announcements and news posts" },
	events: { name: "Event list", hint: "Public meetings and events" },
	documents: {
		name: "Document list",
		hint: "Documents released to the public",
	},
	forms: { name: "Form list", hint: "Forms anybody can fill in" },
	contact: {
		name: "Contact details",
		hint: "Address, email and board contacts",
	},
	questions: { name: "Questions and answers", hint: "Your FAQ posts" },
	closing: {
		name: "Closing information",
		hint: "Your closing information posts",
	},
};
export const pageContent = z.strictObject({
	title: text(160).refine(Boolean, "Give the page a title."),
	intro: rich,
	picture,
	buttons,
	sections: z.array(section).max(20),
});
export type PageContent = z.infer<typeof pageContent>;
export const layoutContent = z.strictObject({
	// A shorter name for headers and tab titles. Empty means the full name.
	name: text(80).default(""),
	pages: z
		.array(
			z.strictObject({
				page: z.enum(menuPages as [MenuPage, ...MenuPage[]]),
				label,
				on: z.boolean(),
			}),
		)
		.length(menuPages.length)
		.refine(
			(rows) => new Set(rows.map((row) => row.page)).size === rows.length,
		),
	footer: z.strictObject({
		text: text(2000),
		address: z.boolean(),
		email: z.boolean(),
	}),
});
export type Layout = z.infer<typeof layoutContent>;

const id = z.uuid();
const draft = { base: id.nullable() };
export const change = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("save"),
		page: z.enum(pageList),
		...draft,
		content: pageContent,
	}),
	z.strictObject({
		action: z.literal("arrange"),
		...draft,
		content: layoutContent,
	}),
	z.strictObject({ action: z.enum(["publish", "discard", "restore"]), id }),
]);
export type Change = z.input<typeof change>;

// What visitors see until somebody edits a page. Nothing here states a fact
// that differs between associations.
const everyPage = { buttons: [], picture: null };
export const defaultPages: Record<Page, PageContent> = {
	home: {
		title: "Welcome to our neighborhood",
		intro:
			"News, meetings and the documents neighbors ask for, all in one place. Glad you stopped by.",
		picture: { kind: "art", scene: "green" },
		buttons: [
			{ label: "Sign in", target: "sign-in" },
			{ label: "New here?", target: "page:resale" },
		],
		sections: [
			{
				kind: "events",
				heading: "Coming up",
				half: true,
				when: "upcoming",
				count: 2,
			},
			{
				kind: "news",
				heading: "Latest news",
				half: true,
				count: 3,
				full: false,
			},
			{
				kind: "cards",
				heading: "How can we help?",
				half: false,
				cards: [
					{
						title: "Pay or check your balance",
						text: "Homeowners can sign in to see what is due and what was paid.",
						target: "sign-in",
					},
					{
						title: "Buying or selling a home",
						text: "Request a resale certificate or register as a new owner.",
						target: "page:resale",
					},
					{
						title: "Ask the board",
						text: "Send a question, report a problem or share an idea.",
						target: "page:contact",
					},
				],
			},
			{
				kind: "text",
				heading: "Get to know the community",
				half: false,
				text: "Neighbors look after this place together. See how the association works and how you can take part.",
				picture: { kind: "art", scene: "houses" },
				buttons: [{ label: "About the community", target: "page:about" }],
			},
		],
	},
	about: {
		...everyPage,
		title: "About the community",
		intro:
			"A neighborhood of homeowners who look after shared spaces together.",
		picture: { kind: "art", scene: "hills" },
		sections: [
			{
				kind: "text",
				heading: "How the association works",
				half: false,
				text: "Every homeowner is part of the association. A volunteer board of owners keeps the records, plans the budget and calls the meetings. Neighbors are the ones who make it work, so questions and new ideas are always welcome.",
				picture: { kind: "art", scene: "path" },
				buttons: [
					{ label: "See upcoming meetings", target: "page:events" },
					{ label: "Contact the board", target: "page:contact" },
				],
			},
			{ kind: "questions", heading: "Good to know", half: false },
		],
	},
	news: {
		...everyPage,
		title: "News and announcements",
		intro: "What is happening around the neighborhood.",
		sections: [
			{ kind: "news", heading: "", half: false, count: 20, full: true },
		],
	},
	events: {
		...everyPage,
		title: "Events and meetings",
		intro: "Come by, say hello and have your say.",
		sections: [
			{
				kind: "events",
				heading: "Coming up",
				half: false,
				when: "upcoming",
				count: 12,
			},
			{
				kind: "events",
				heading: "Earlier meetings",
				half: false,
				when: "past",
				count: 6,
			},
		],
	},
	documents: {
		...everyPage,
		title: "Documents",
		intro:
			"Rules, minutes and other records open to everybody. Homeowners find more after signing in.",
		buttons: [{ label: "Search all public documents", target: "records" }],
		sections: [
			{
				kind: "documents",
				heading: "",
				half: false,
				text: "",
				categories: [],
				count: 10,
			},
		],
	},
	resale: {
		...everyPage,
		title: "Buying, selling or just moved in",
		intro: "What sellers, title companies and new neighbors usually need.",
		picture: { kind: "art", scene: "houses" },
		sections: [
			{
				kind: "forms",
				heading: "Selling or closing on a home",
				half: true,
				text: "Owners, attorneys and title companies can request a resale certificate or closing information here.",
				forms: ["closing"],
			},
			{
				kind: "forms",
				heading: "Welcome, new owners",
				half: true,
				text: "Just moved in? Tell us who you are, so notices and mail reach you.",
				forms: ["registration"],
			},
			{ kind: "closing", heading: "Good to know before closing", half: false },
			{
				kind: "documents",
				heading: "Association budgets",
				half: false,
				text: "",
				categories: ["budgets"],
				count: 10,
			},
		],
	},
	contact: {
		...everyPage,
		title: "Contact us",
		intro: "A volunteer will read your message and get back to you.",
		picture: { kind: "art", scene: "lamp" },
		sections: [
			{
				kind: "forms",
				heading: "Send a message",
				half: true,
				text: "Questions, problems and ideas all go to the right person.",
				forms: ["contact", "service"],
			},
			{
				kind: "contact",
				heading: "Write or call on us",
				half: true,
				text: "",
				address: true,
				email: false,
				people: true,
			},
		],
	},
};
export const defaultLayout: Layout = {
	name: "",
	pages: [
		{ page: "about", label: "Community", on: true },
		{ page: "news", label: "News", on: true },
		{ page: "events", label: "Events", on: true },
		{ page: "documents", label: "Documents", on: true },
		{ page: "resale", label: "Buying and selling", on: true },
		{ page: "contact", label: "Contact", on: true },
	],
	footer: { text: "", address: true, email: false },
};
