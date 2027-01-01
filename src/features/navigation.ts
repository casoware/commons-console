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
	if (access.actions.includes("properties.view"))
		work.push({
			to: "/app/properties",
			label: "Properties",
			icon: IconBuildingEstate,
		});
	if (access.actions.includes("properties.view"))
		work.push({
			to: "/app/ownership",
			label: "Ownership",
			icon: IconHistory,
		});
	if (access.matters)
		work.push({ to: "/app/matters", label: "Matters", icon: IconGavel });
	if (access.actions.includes("accounting.view"))
		work.push({
			to: "/app/accounting",
			label: "Accounting",
			icon: IconCalculator,
		});
	if (access.actions.includes("accounting.view"))
		work.push({ to: "/app/billing", label: "Billing", icon: IconReceipt });
	if (access.actions.includes("vendors.view"))
		work.push({
			to: "/app/vendors",
			label: "Vendors",
			icon: IconBuildingStore,
		});
	if (access.actions.some((k) => k.startsWith("mailbox.")))
		work.push({ to: "/app/inbox", label: "Inbox", icon: IconMail });
	if (
		access.actions.includes("migration.manage") &&
		access.actions.includes("properties.view")
	)
		work.push({
			to: "/app/migration",
			label: "Migration",
			icon: IconFileImport,
		});
	if (access.actions.some((k) => k.startsWith("custody.")))
		work.push({
			to: "/app/custody",
			label: "Records custody",
			icon: IconFiles,
		});
	if (
		access.actions.some(
			(k) => k.startsWith("operations.") || k === "access.manage",
		)
	)
		work.push({
			to: "/app/operations",
			label: "Operations",
			icon: IconHeartbeat,
		});
	if (access.actions.includes("access.manage"))
		work.push({
			to: "/app/access",
			label: "Offices and access",
			icon: IconUsersGroup,
		});
	if (access.actions.includes("access.manage"))
		work.push({ to: "/app/accounts", label: "Accounts", icon: IconUserCog });
	if (administration !== "none")
		work.push({
			to: "/app/settings",
			label:
				administration === "pending" ? "Accept administration" : "Settings",
			icon: IconSettings,
		});
	if (access.actions.includes("site.publish"))
		work.push({ to: "/app/website", label: "Website", icon: IconWorld });
	work.push({
		to: "/app/meetings",
		label: "Meetings",
		icon: IconCalendarEvent,
	});
	if (access.actions.some((k) => k.startsWith("voting.")))
		work.push({ to: "/app/voting", label: "Voting", icon: IconChecklist });
	if (access.actions.some((k) => k.startsWith("announcements.")))
		work.push({
			to: "/app/announcements",
			label: "Announcements",
			icon: IconSpeakerphone,
		});
	work.push({ to: "/app/forms", label: "Forms", icon: IconForms });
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
