import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { refusalText } from "#/lib/fault.server";
import { refused } from "#/lib/public-error";
import { type Actor, requireActor } from "../access/access.server";
import * as service from "./personal.server";

type Work<T> = (
	s: typeof service,
	database: typeof db,
	actor: Actor,
) => Promise<T>;
export async function read<T>(work: Work<T>) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await work(service, db, await requireActor(getRequestHeaders()));
	} catch (error) {
		throw refused(error, "Settings unavailable");
	}
}
/** A change, with the refusal as an answer that a screen can show. */
export async function save<T>(
	work: Work<T>,
): Promise<{ ok: true; result: T } | { ok: false; message: string }> {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return {
			ok: true,
			result: await work(service, db, await requireActor(getRequestHeaders())),
		};
	} catch (error) {
		return {
			ok: false,
			message: refusalText(error, "Could not save. Refresh and try again."),
		};
	}
}
