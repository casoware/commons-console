import { db } from "#/db";
import { requireActor } from "../access/access.server";
import { AccountingError } from "../accounting/setup.server";
import type { Command, Selection } from "./input";
import { changeVendor } from "./payables.server";
import { readVendors } from "./read.server";
import { VendorError } from "./rights.server";

export async function read(headers: Headers, input: Selection) {
	try {
		return await readVendors(db, await requireActor(headers), input);
	} catch {
		throw new Error("Vendor register unavailable");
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
			error:
				error instanceof VendorError || error instanceof AccountingError
					? error.message
					: "Could not save. Check for a duplicate or a change in access.",
		};
	}
}
