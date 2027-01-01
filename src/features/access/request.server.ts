import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { RegisterError } from "../properties/access.server";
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
// Pass on a refusal written for the administrator. Everything else stays generic.
export async function explain(
	change: () => Promise<{ ok: boolean }>,
): Promise<{ ok: boolean; message?: string }> {
	try {
		return await change();
	} catch (error) {
		if (error instanceof RegisterError)
			return { ok: false, message: error.message };
		throw error;
	}
}
