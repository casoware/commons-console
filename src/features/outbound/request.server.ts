import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { refused } from "#/lib/public-error";
import { type Actor, requireActor } from "../access/access.server";
import type { Database } from "../properties/access.server";
import { changeHeld, listHeld } from "./held.server";
import {
	confirmLimits,
	heldAmong,
	limitStatus,
	readLimits,
	readShared,
	saveLimits,
	saveShared,
} from "./limits.server";

const service = {
	confirmLimits,
	changeHeld,
	listHeld,
	heldAmong,
	limitStatus,
	readLimits,
	readShared,
	saveLimits,
	saveShared,
};
export async function request<T>(
	work: (s: typeof service, database: Database, actor: Actor) => Promise<T>,
) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await work(service, db, await requireActor(getRequestHeaders()));
	} catch (error) {
		throw refused(error, "Mail limits unavailable");
	}
}
