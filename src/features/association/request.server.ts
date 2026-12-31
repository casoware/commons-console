import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { type Actor, requireActor } from "#/features/access/access.server";
import { createAssociation } from "./association.server";

export const service = createAssociation(db);
export async function request<T>(fn: (actor: Actor) => Promise<T>) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await fn(await requireActor(getRequestHeaders()));
	} catch {
		throw new Error("Association settings unavailable");
	}
}
