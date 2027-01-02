import {
	type Icon,
	IconBuildingEstate,
	IconCalendarEvent,
	IconChecklist,
	IconCoin,
	IconFiles,
	IconForms,
	IconGavel,
	IconHome,
	IconInbox,
	IconLayoutDashboard,
	IconScale,
	IconSettings,
	IconUser,
	IconWorld,
} from "@tabler/icons-react";
import type { Part } from "#/components/section";
import type { accessContext } from "./access/access.functions";
import type { Action } from "./access/permissions";
import { screenRefusal } from "./access/screens";
import type { associationStatus } from "./association/association.functions";

declare module "@tanstack/react-router" {
	interface HistoryState {
		/** The record that a screen opens with, where it has no readable address. */
		record?: string;
		/** What the record is for: the message of a new bill, the person to merge. */
		from?: string;
	}
}

export type Destination = {
	to: string;
	label: string;
	// Its pages. They are under it in the menu.
	parts?: ScreenPart[];
	// More to jump to, which the screen has in a sidebar of its own.
	jumps?: Part[];
};
type ScreenPart = Part & {
	// The rights that open it, one of every group. The screen asks for the rest.
	needs?: Action[][];
};
export type Group = {
	title: string;
	icon: Icon;
	items: Destination[];
};
const parts = (
	entries: Record<string, string>,
	group?: string,
	key = "view",
): ScreenPart[] =>
	Object.entries(entries).map(([id, label]) => ({
		label,
		search: { [key]: id },
		group,
	}));
const needing = (
	needs: Action[][],
	entries: Record<string, string>,
	group?: string,
) => parts(entries, group).map((part) => ({ ...part, needs }));
// The screen says who can open it, once it has asked.
const asks = (part: ScreenPart) => ({ ...part, asks: true });
// The inbox has its mailboxes and folders in a sidebar of its own.
const inbox: Part[] = [
	{ label: "Unassigned conversations", search: { folder: "unassigned" } },
	{ label: "My conversations", search: { folder: "mine" } },
];
// The pages of each screen. The menu lists them and the jump finds them.
const inside: Record<string, ScreenPart[]> = {
	"/app/properties": [
		...parts({ properties: "Properties", people: "People" }),
		...needing([["properties.correct"]], { delivery: "Delivery" }).map(asks),
	],
	"/app/ownership": parts(
		{
			homes: "Homes",
			changes: "Roster changes",
			documents: "Recorded documents",
			land: "Association land",
			record: "Association record",
		},
		undefined,
		"tab",
	),
	"/app/forms": [
		...parts({ open: "Open forms", submissions: "Submissions" }),
		...needing([["forms.review", "forms.assign"]], {
			mine: "Assigned to me",
			aside: "Set aside",
		}),
		...needing([["forms.manage"]], { editor: "Form editor" }),
	],
	"/app/accounting": [
		...parts(
			{
				review: "Treasurer review",
				reconcile: "Reconcile",
				statements: "Statements",
			},
			"Work",
			"section",
		),
		...parts(
			{
				journal: "Journal",
				registers: "Registers",
				budgets: "Budgets",
				reports: "Reports",
				close: "Close and archive",
			},
			"Books",
			"section",
		),
		...parts(
			{
				account: "Accounts",
				fund: "Funds",
				map: "Posting mappings",
				period: "Fiscal periods",
			},
			"Setup",
			"section",
		),
	],
	"/app/billing": [
		...parts({ invoices: "Invoices" }),
		...needing([["accounting.post"]], {
			draft: "New draft",
			assessments: "Assessments",
		}),
		...parts({
			payments: "Payments",
			deposits: "Deposits",
			processor: "Processor",
			collections: "Collections",
		}),
		...needing([["accounting.correct"]], { settings: "Settings" }),
	],
	"/app/vendors": [
		...needing([["vendors.view"]], {
			directory: "Directory",
			contracts: "Contracts",
		}),
		...needing([["vendors.view"], ["accounting.view"], ["payables.view"]], {
			payables: "Payables",
			reimbursements: "Reimbursements",
		}),
		...needing([["access.manage", "vendors.correct"]], {
			conflicts: "Conflicts",
		}),
		...needing([["access.manage"]], { authority: "Authority" }),
	],
	"/app/meetings": [
		...parts({
			upcoming: "Upcoming",
			earlier: "Earlier",
			notices: "Notices",
		}),
		...needing([["checklists.work", "checklists.manage"]], {
			checklist: "Checklist",
		}),
	],
	"/app/voting": [
		...parts({ open: "Open" }),
		...needing([["voting.manage", "voting.register", "voting.approve"]], {
			draft: "Draft",
		}),
		...parts({ closed: "Closed" }),
	],
	"/app/matters": parts({ active: "Open and waiting", closed: "Closed" }),
	"/app/export": [
		...parts({ packages: "Packages" }),
		...parts({ prepare: "Prepare a package" }).map(asks),
		...needing([["custody.manage"]], { retention: "Retention and holds" }),
	],
	"/app/website": parts({
		pages: "Pages",
		menu: "Menu and footer",
		posts: "Posts and alerts",
	}),
	"/app/announcements": parts({
		drafts: "Drafts",
		scheduled: "Scheduled",
		sent: "Sent",
		rules: "Delivery rules",
	}),
	"/app/access": parts({
		decisions: "Decisions due",
		offices: "Offices and terms",
		rights: "Rights",
		presets: "Presets",
		addresses: "Shared addresses",
		delegations: "Delegations",
	}),
	"/app/accounts": parts({
		open: "Open",
		invited: "Invited",
		closed: "Closed",
		all: "All",
		people: "Invite people",
	}),
	"/app/operations": [
		...needing([["access.manage"]], { held: "Held mail" }),
		...needing([["operations.view", "operations.manage"]], {
			backup: "Backup and restore",
			integrations: "Integrations",
			work: "Background work",
			contacts: "Recovery contacts",
		}),
	],
	"/app/migration": parts({
		files: "Add files",
		history: "Import history",
		records: "Imported records",
	}),
	"/app/settings": parts({
		identity: "Identity",
		correspondence: "Correspondence",
		defaults: "Calendar and billing",
		notices: "Notices of a new account",
		mail: "Mail limit",
		shared: "Shared addresses",
		requests: "Request limits",
	}),
	"/app/security": parts({
		"sign-in": "Sign-in",
		devices: "Devices",
		name: "Name and signature",
		notices: "Notices",
		inbox: "Inbox",
		history: "History",
	}),
};
// Everything the board works with, in the order of the menu. A group is a
// section of the menu: its screens are under it, and their pages under them.
const work: Group[] = [
	{
		title: "Inbox",
		icon: IconInbox,
		items: [
			{
				to: "/app/inbox",
				label: "Inbox",
			},
		],
	},
	{
		title: "People and homes",
		icon: IconBuildingEstate,
		items: [
			{ to: "/app/properties", label: "Properties" },
			{ to: "/app/approvals", label: "Approvals" },
			{ to: "/app/ownership", label: "Ownership" },
			{ to: "/app/forms", label: "Forms" },
		],
	},
	{
		title: "Money",
		icon: IconCoin,
		items: [
			{ to: "/app/accounting", label: "Accounting" },
			{ to: "/app/billing", label: "Billing" },
			{ to: "/app/vendors", label: "Vendors" },
		],
	},
	{
		title: "Meetings and votes",
		icon: IconGavel,
		items: [
			{ to: "/app/meetings", label: "Meetings" },
			{ to: "/app/voting", label: "Voting" },
		],
	},
	{
		title: "Documents",
		icon: IconFiles,
		items: [{ to: "/app/documents", label: "Documents" }],
	},
	{
		title: "Matters",
		icon: IconScale,
		items: [{ to: "/app/matters", label: "Matters" }],
	},
	{
		title: "Website and announcements",
		icon: IconWorld,
		items: [
			{ to: "/app/website", label: "Website" },
			{ to: "/app/announcements", label: "Announcements" },
		],
	},
	{
		title: "Administration",
		icon: IconSettings,
		items: [
			{ to: "/app/access", label: "Offices and access" },
			{ to: "/app/accounts", label: "Accounts" },
			{ to: "/app/operations", label: "Operations" },
			{ to: "/app/migration", label: "Migration" },
			{ to: "/app/export", label: "Export" },
			{ to: "/app/settings", label: "Settings" },
		],
	},
];
const start: Group = {
	title: "Overview",
	icon: IconLayoutDashboard,
	items: [{ to: "/app", label: "Overview" }],
};
// A homeowner has a few screens, each an entry of its own.
const home: Group[] = (
	[
		["My homes", "/app/resident", IconHome],
		["Documents", "/app/documents", IconFiles],
		["Meetings", "/app/meetings", IconCalendarEvent],
		["Voting", "/app/voting", IconChecklist],
		["Forms", "/app/forms", IconForms],
	] as const
).map(([title, to, icon]) => ({ title, icon, items: [{ to, label: title }] }));

// Somebody can be invited to one matter without any other right.
const matters: Group = {
	title: "Matters",
	icon: IconScale,
	items: [{ to: "/app/matters", label: "Matters" }],
};

export function navigationFor(
	access: Awaited<ReturnType<typeof accessContext>>,
	administration: Awaited<ReturnType<typeof associationStatus>>,
): Group[] {
	const held = (item: Destination): Destination => ({
		...item,
		jumps: item.to === "/app/inbox" ? inbox : undefined,
		parts: inside[item.to]?.filter(
			({ needs }) =>
				!needs?.some(
					(group) => !group.some((right) => access.actions.includes(right)),
				),
		),
	});
	if (access.context === "homeowner")
		return [
			start,
			...[
				...home.filter(
					({ items }) => !screenRefusal(items[0].to, access.actions),
				),
				...(access.matters ? [matters] : []),
			].map((group) => ({ ...group, items: group.items.map(held) })),
		];
	const offered = ({ to, label }: Destination): Destination[] => {
		if (to === "/app/matters" && !access.matters) return [];
		if (to === "/app/settings") {
			if (administration === "none") return [];
			if (administration === "pending")
				return [{ to, label: "Accept administration" }];
		}
		return screenRefusal(to, access.actions) ? [] : [held({ to, label })];
	};
	return [
		start,
		...work
			.map((group) => ({ ...group, items: group.items.flatMap(offered) }))
			.filter((group) => group.items.length),
	];
}
/**
 * The page of each screen that the count of the screen is about, as the server
 * counts it.
 */
export const waitsAt: Record<string, string> = {
	"/app/forms": "submissions",
	"/app/accounting": "statements",
	"/app/meetings": "checklist",
	"/app/operations": "held",
};
/** Everybody has these, whatever their rights. The top bar opens them too. */
export const account: Group = {
	title: "Account",
	icon: IconUser,
	items: [
		{ to: "/app/notifications", label: "Notifications" },
		{
			to: "/app/security",
			label: "Account security",
			parts: inside["/app/security"],
		},
	],
};
/** The screen that an address belongs to, if the menu has it. */
export const placeOf = (groups: Group[], path: string) => {
	for (const group of groups)
		for (const item of group.items)
			if (
				path === item.to ||
				(item.to !== "/app" && path.startsWith(`${item.to}/`))
			)
				return { group, item };
};
/** What somebody can jump to in a section. A page says where it belongs. */
export const jumpsIn = (group: Group) =>
	group.items.flatMap(
		({
			to,
			label,
			parts = [],
			jumps = [],
		}): {
			to: string;
			label: string;
			search?: Record<string, string>;
		}[] => [
			{ to, label },
			...[...parts, ...jumps].map((part) => ({
				to,
				label: `${label} · ${part.group ? `${part.group} · ` : ""}${part.label}`,
				search: part.search,
			})),
		],
	);
