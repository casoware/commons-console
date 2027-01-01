// The folders of the inbox, in the order of the screen.
export const folders = {
	open: "Open",
	unassigned: "Unassigned",
	mine: "Mine",
	assigned: "Assigned",
	waiting: "Pending",
	resolved: "Closed",
} as const;
export const moreFolders = {
	unread: "Unread",
	due: "Follow-up due",
	drafts: "My drafts",
	sent: "Sent",
	review: "Delivery problems",
	all: "All conversations",
} as const;
export const folderNames = { ...folders, ...moreFolders };
export type Folder = keyof typeof folderNames;
export const folderKeys = Object.keys(folderNames) as [Folder, ...Folder[]];
