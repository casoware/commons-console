import { z } from "zod";

// The one choice about electronic communication from the association: all of it
// or none. Mail about the account itself is not part of it.
export const communicationLimit = 2000;
/** What a person reads beside the choice until the association writes its own. */
export const defaultCommunicationText = (name: string) =>
	[
		`${name.charAt(0).toUpperCase()}${name.slice(1)} keeps electronic communication to a minimum. It is about your home, the finances of your property and the association.`,
		"More is sent by email than by post. To keep costs down, only required mailings go by post. To stay up to date, choose email.",
	].join("\n\n");
export const choices = {
	yes: {
		label: "Send it by email",
		detail: "Notices, invoices and news from the association.",
		recorded: "By email",
	},
	no: {
		label: "No email from the association",
		detail: "Required mailings come by post. Nothing else is sent.",
		recorded: "No email. Required mailings by post",
	},
} as const;
export type Answer = keyof typeof choices;
export const answer = z.enum(["yes", "no"]);
/** Not part of the choice, and said beside it. */
export const alwaysSent =
	"Messages about your account, such as sign-in codes, always go to your email address.";

type Recorded = {
	electronic: boolean | null;
	emailNotice: boolean;
	optionalNews: boolean;
	postal: boolean;
};
/**
 * The record that still counts for these contact details, from a list with the
 * latest first. A refusal holds for any details.
 */
export function countingChoice<
	T extends { personId: string; revision: number; electronic: boolean | null },
>(rows: T[], person: { id: string; revision: number }) {
	const last = rows.find((row) => row.personId === person.id);
	return last?.revision === person.revision || last?.electronic === false
		? last
		: undefined;
}
/** A record of the choice in words, also from before it was one question. */
export const communicationText = (row?: Recorded) =>
	!row
		? "Not asked yet. Required mailings by post"
		: row.electronic !== null
			? choices[row.electronic ? "yes" : "no"].recorded
			: [
					row.emailNotice && !row.postal
						? "Notices by email"
						: row.emailNotice
							? "Notices by post, email allowed"
							: "Notices by post",
					row.optionalNews && "news by email",
					"to be asked",
				]
					.filter(Boolean)
					.join(", ");
