import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { refusalText } from "#/lib/fault.server";
import { refused } from "#/lib/public-error";
import { type Actor, requireActor } from "../access/access.server";

export async function request<T>(work: (a: Actor) => Promise<T>) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await work(await requireActor(getRequestHeaders()));
	} catch (error) {
		throw refused(error, "Matters unavailable");
	}
}
export async function save(work: (a: Actor) => Promise<string>) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return {
			id: await work(await requireActor(getRequestHeaders())),
			error: null,
		};
	} catch (error) {
		return {
			id: null,
			error: refusalText(error, "Could not save. Refresh and try again."),
		};
	}
}
export { db };
