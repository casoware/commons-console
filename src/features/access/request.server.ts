import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { type Actor, requireActor } from "./access.server";
import { createRegister } from "./register.server";

const service = createRegister(db);
export async function request<T>(
	fn: (s: typeof service, actor: Actor) => Promise<T>,
) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await fn(service, await requireActor(getRequestHeaders()));
	} catch {
		throw new Error("Access register unavailable");
	}
}
