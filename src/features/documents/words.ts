import type { audiences, EvidenceKind } from "./input";

export type Audience = (typeof audiences)[number];
export const sharedKeeper = "Every office that manages documents";
export const heldBy = "Only the person who uploaded it";
export const evidenceNames: Record<EvidenceKind, string> = {
	recovery: "Account recovery",
	property: "Property records",
	journal: "Journal entries",
	statement: "Bank reconciliations",
	invoice: "Invoices",
	proxy: "Proxies",
	contact: "Calls and letters",
	task: "Checklist updates",
	matter: "Matters",
	certificate: "Election certificates",
};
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
