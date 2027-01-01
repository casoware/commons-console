// Who can open something in the library. A folder names its audience. That of a
// document is the widest of its releases, or the board when it has none. Nothing
// passes from a folder to what is in it, so moving changes no access.
//
// To add another audience, such as a committee, add its value here with its
// width, to the folder in the schema and to `reaches` in publications.server.ts.
export const audiences = ["board", "member", "public"] as const;
export type Audience = (typeof audiences)[number];
export const audienceWords: Record<Audience, { name: string; who: string }> = {
	public: { name: "Public", who: "Everybody, on the public website too" },
	member: { name: "Members", who: "Every member with an approved home" },
	board: { name: "Board", who: "Only the board" },
};
const width = (audience: Audience) => audiences.indexOf(audience);
/** Whether more people can open something after this change than before. */
export const widens = (from: Audience, to: Audience) => width(to) > width(from);
export const widest = (all: Audience[]): Audience =>
	all.reduce<Audience>((a, b) => (widens(a, b) ? b : a), "board");

// Releases from before the tree, which nobody can make any more.
export const earlierReaders = {
	board: "The board",
	committee: "All committees",
	officer: "All officers",
	individual: "One person",
} as const;
export type Release = {
	audience: Audience | "household" | keyof typeof earlierReaders;
	office: string | null;
	recipient: string | null;
	home: string | null;
};
/** Who a release is for, in words. */
export const readers = (release: Release) =>
	release.home ??
	release.office ??
	release.recipient ??
	(release.audience === "household"
		? "One home"
		: release.audience === "public" || release.audience === "member"
			? audienceWords[release.audience].name
			: earlierReaders[release.audience]);
