import type { audiences } from "./input";

export type Audience = (typeof audiences)[number];
export const sharedKeeper = "Every office that manages documents";
export const audienceNames: Record<Audience, string> = {
	public: "Everyone, on the public site",
	member: "All members",
	board: "The board",
	committee: "All committees",
	officer: "All officers",
	individual: "One person",
};
export function readers(release: {
	audience: Audience;
	office: string | null;
	recipient: string | null;
}) {
	return release.office ?? release.recipient ?? audienceNames[release.audience];
}
