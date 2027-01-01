import {
	type Icon,
	IconBell,
	IconBuildingEstate,
	IconBuildingStore,
	IconCalculator,
	IconCalendarEvent,
	IconChecklist,
	IconFileImport,
	IconFiles,
	IconForms,
	IconGavel,
	IconHeartbeat,
	IconHistory,
	IconHome,
	IconMail,
	IconReceipt,
	IconSettings,
	IconShieldLock,
	IconSpeakerphone,
	IconUserCog,
	IconUsersGroup,
	IconWorld,
} from "@tabler/icons-react";
import type { accessContext } from "./access/access.functions";
import { screenRefusal } from "./access/screens";
import type { associationStatus } from "./association/association.functions";

type Destination = {
	to:
		| "/app/properties"
		| "/app/ownership"
		| "/app/matters"
		| "/app/meetings"
		| "/app/operations"
		| "/app/voting"
		| "/app/announcements"
		| "/app/accounting"
		| "/app/billing"
		| "/app/resident"
		| "/app/security"
		| "/app/notifications"
		| "/app/documents"
		| "/app/forms"
		| "/app/website"
		| "/app/vendors"
		| "/app/inbox"
		| "/app/access"
		| "/app/accounts"
		| "/app/migration"
		| "/app/custody"
		| "/app/settings";
	label: string;
	icon: Icon;
};
type Group = { title: string; items: Destination[] };
export function navigationFor(
	access: Awaited<ReturnType<typeof accessContext>>,
	administration: Awaited<ReturnType<typeof associationStatus>>,
) {
	const work: Destination[] = [];
	const personal: Destination[] = [];
	if (!access.officeId)
		personal.push({ to: "/app/resident", label: "My homes", icon: IconHome });
	const add = (to: Destination["to"], label: string, icon: Icon) => {
		if (!screenRefusal(to, access.actions)) work.push({ to, label, icon });
	};
	add("/app/properties", "Properties", IconBuildingEstate);
	add("/app/ownership", "Ownership", IconHistory);
	if (access.matters) add("/app/matters", "Matters", IconGavel);
	add("/app/accounting", "Accounting", IconCalculator);
	add("/app/billing", "Billing", IconReceipt);
	add("/app/vendors", "Vendors", IconBuildingStore);
	add("/app/inbox", "Inbox", IconMail);
	add("/app/migration", "Migration", IconFileImport);
	add("/app/custody", "Records custody", IconFiles);
	add("/app/operations", "Operations", IconHeartbeat);
	add("/app/access", "Offices and access", IconUsersGroup);
	add("/app/accounts", "Accounts", IconUserCog);
	if (administration !== "none")
		add(
			"/app/settings",
			administration === "pending" ? "Accept administration" : "Settings",
			IconSettings,
		);
	add("/app/website", "Website", IconWorld);
	add("/app/meetings", "Meetings", IconCalendarEvent);
	add("/app/voting", "Voting", IconChecklist);
	add("/app/announcements", "Announcements", IconSpeakerphone);
	add("/app/forms", "Forms", IconForms);
	const groups: Group[] = [
		{ title: "Association", items: work },
		{
			title: "Records",
			items: [{ to: "/app/documents", label: "Documents", icon: IconFiles }],
		},
		{
			title: "Personal",
			items: [
				...personal,
				{ to: "/app/notifications", label: "Notifications", icon: IconBell },
				{
					to: "/app/security",
					label: "Account security",
					icon: IconShieldLock,
				},
			],
		},
	];
	return groups.filter((g) => g.items.length);
}
