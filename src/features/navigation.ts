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
	IconWorld,
} from "@tabler/icons-react";
import type { accessContext } from "./access/access.functions";
import { screenRefusal } from "./access/screens";
import type { associationStatus } from "./association/association.functions";

declare module "@tanstack/react-router" {
	interface HistoryState {
		/** The record that a screen opens with, where it has no readable address. */
		record?: string;
	}
}

export type Destination = {
	to: string;
	label: string;
	// Parts of the screen that have an address of their own.
	parts?: { label: string; search: Record<string, string> }[];
};
export type Group = {
	title: string;
	icon: Icon;
	items: Destination[];
};
// Everything the board works with, in the order of the menu. A group is a
// section: its screens are in the sidebar beside the page.
const work: Group[] = [
	{
		title: "Inbox",
		icon: IconInbox,
		items: [
			{
				to: "/app/inbox",
				label: "Inbox",
				parts: [
					{
						label: "Unassigned conversations",
						search: { folder: "unassigned" },
					},
					{ label: "My conversations", search: { folder: "mine" } },
				],
			},
		],
	},
	{
		title: "People and homes",
		icon: IconBuildingEstate,
		items: [
			{ to: "/app/properties", label: "Properties" },
			{ to: "/app/approvals", label: "Approvals" },
			{
				to: "/app/ownership",
				label: "Ownership",
				parts: [
					{ label: "Roster changes", search: { tab: "changes" } },
					{ label: "Recorded documents", search: { tab: "documents" } },
				],
			},
			{ to: "/app/forms", label: "Forms" },
		],
	},
	{
		title: "Money",
		icon: IconCoin,
		items: [
			{
				to: "/app/accounting",
				label: "Accounting",
				parts: [
					{ label: "Treasurer review", search: { section: "review" } },
					{ label: "Statements", search: { section: "statements" } },
					{ label: "Journal", search: { section: "journal" } },
					{ label: "Reports", search: { section: "reports" } },
					{ label: "Budgets", search: { section: "budgets" } },
				],
			},
			{ to: "/app/billing", label: "Billing" },
			{
				to: "/app/vendors",
				label: "Vendors",
				parts: [{ label: "Payables", search: { tab: "Payables" } }],
			},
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
		title: "Records",
		icon: IconFiles,
		items: [
			{ to: "/app/documents", label: "Documents" },
			{ to: "/app/matters", label: "Matters" },
			{ to: "/app/custody", label: "Records custody" },
		],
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
	if (access.context === "homeowner")
		return [
			start,
			...home.filter(
				({ items }) => !screenRefusal(items[0].to, access.actions),
			),
			...(access.matters ? [matters] : []),
		];
	const offered = ({ to, label, parts }: Destination): Destination[] => {
		if (to === "/app/matters" && !access.matters) return [];
		if (to === "/app/settings") {
			if (administration === "none") return [];
			if (administration === "pending")
				return [{ to, label: "Accept administration" }];
		}
		return screenRefusal(to, access.actions) ? [] : [{ to, label, parts }];
	};
	return [
		start,
		...work
			.map((group) => ({ ...group, items: group.items.flatMap(offered) }))
			.filter((group) => group.items.length),
	];
}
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
/** What somebody can jump to in a section. */
export const jumpsIn = (group: Group) =>
	group.items.flatMap(
		({
			to,
			label,
			parts = [],
		}): {
			to: string;
			label: string;
			search?: Record<string, string>;
		}[] => [{ to, label }, ...parts.map((part) => ({ to, ...part }))],
	);
