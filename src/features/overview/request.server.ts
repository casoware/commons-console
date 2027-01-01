import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { refused } from "#/lib/public-error";
import { requireActor } from "../access/access.server";
import { dueDecisions } from "../access/review.server";
import { waiting } from "./overview.server";

export async function read() {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		const actor = await requireActor(getRequestHeaders());
		const [due, work] = await Promise.all([
			dueDecisions(db, actor),
			waiting(db, actor),
		]);
		return { due, work };
	} catch (error) {
		throw refused(error, "The overview did not load. Refresh the page.");
	}
}
