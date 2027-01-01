import { db } from "#/db";
import { refusalText } from "#/lib/fault.server";
import { refused } from "#/lib/public-error";
import { requireActor } from "../access/access.server";
import type { Command, Selection } from "./input";
import { changeVendor } from "./payables.server";
import { readVendors } from "./read.server";

export async function read(headers: Headers, input: Selection) {
	try {
		return await readVendors(db, await requireActor(headers), input);
	} catch (error) {
		throw refused(error, "Vendor register unavailable");
	}
}
export async function change(headers: Headers, input: Command) {
	try {
		return {
			id: await changeVendor(db, await requireActor(headers), input),
			error: null,
		};
	} catch (error) {
		return {
			id: null,
			error: refusalText(
				error,
				"Could not save. Check for a duplicate or a change in access.",
			),
		};
	}
}
