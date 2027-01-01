import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { type Actor, requireActor } from "#/features/access/access.server";
import { refused } from "#/lib/public-error";
import { createAssociation } from "./association.server";

export const service = createAssociation(db);
export async function request<T>(fn: (actor: Actor) => Promise<T>) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await fn(await requireActor(getRequestHeaders()));
	} catch (error) {
		throw refused(error, "Association settings unavailable");
	}
}
