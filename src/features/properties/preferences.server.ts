import { desc, eq } from "drizzle-orm";
import type { Database } from "./access.server";
import { contactChoices as choices, people } from "./schema";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
const list = new Intl.ListFormat("en-US");

/**
 * Carry what a person chose over to their corrected contact details. Only a
 * choice whose channel is gone ends. Returns a sentence that names those.
 * Nobody has confirmed the new details yet, so that date does not carry over.
 */
export async function keepPreferences(
	tx: Tx,
	personId: string,
	createdBy: string,
) {
	const [person] = await tx
		.select({
			revision: people.revision,
			email: people.email,
			phone: people.phone,
			mailingAddress: people.mailingAddress,
		})
		.from(people)
		.where(eq(people.id, personId));
	const [prior] = await tx
		.select()
		.from(choices)
		.where(eq(choices.personId, personId))
		.orderBy(desc(choices.id))
		.limit(1);
	// Choices for still earlier details ended with those.
	if (!person || prior?.revision !== person.revision - 1) return "";
	const { id, createdAt, ...kept } = prior;
	const ended: string[] = [];
	const drop = (
		key: "shareEmail" | "sharePhone" | "shareAddress",
		text: string,
	) => {
		if (kept[key]) ended.push(text);
		kept[key] = false;
	};
	if (!person.email) {
		if (kept.emailNotice || kept.optionalNews)
			ended.push("communication by email");
		kept.emailNotice = kept.optionalNews = false;
		// Nothing to agree to now. A new address is asked about. A refusal stays.
		if (kept.electronic) kept.electronic = null;
		drop("shareEmail", "email in the directory");
	}
	if (!person.phone) drop("sharePhone", "phone in the directory");
	if (!person.mailingAddress)
		drop("shareAddress", "mailing address in the directory");
	const lost =
		kept.contactBy === "email"
			? !person.email
			: kept.contactBy && kept.contactBy !== "postal" && !person.phone;
	if (lost) {
		ended.push("the best way to reach them");
		kept.contactBy = null;
	}
	await tx.insert(choices).values({
		...kept,
		revision: person.revision,
		confirmedOn: null,
		createdBy,
	});
	return ended.length
		? `These preferences ended, because the contact detail was removed: ${list.format(ended)}.`
		: "";
}
