import { db } from "#/db";
import { refused } from "#/lib/public-error";
import { type Actor, requireActor } from "../access/access.server";
import { act, inbox } from "./inbox.server";
import { saveDraft } from "./outbound.server";
import { visit } from "./presence.server";
import { readProfile, saveProfile } from "./profile.server";
import { readSetup, saveSetup, testSetup } from "./setup.server";

const service = {
	inbox,
	act,
	saveDraft,
	readSetup,
	saveSetup,
	testSetup,
	visit,
	readProfile,
	saveProfile,
};
export async function request<T>(
	headers: Headers,
	fn: (m: typeof service, database: typeof db, a: Actor) => Promise<T>,
) {
	try {
		return await fn(service, db, await requireActor(headers));
	} catch (error) {
		throw refused(
			error,
			"Mail unavailable. Check permissions or refresh the conversation.",
		);
	}
}
