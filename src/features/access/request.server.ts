import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { RegisterError } from "../properties/access.server";
import { type Actor, requireActor } from "./access.server";
import { changeAccount, listAccounts } from "./accounts.server";
import { createRegister } from "./register.server";
import { SharedAddress } from "./shared.server";

const service = createRegister(db);
async function run<T>(work: (actor: Actor) => Promise<T>) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await work(await requireActor(getRequestHeaders()));
	} catch {
		throw new Error("Access register unavailable");
	}
}
export const request = <T>(
	fn: (s: typeof service, actor: Actor) => Promise<T>,
) => run((actor) => fn(service, actor));
const accountService = { changeAccount, listAccounts };
export const accounts = <T>(
	fn: (
		s: typeof accountService,
		database: typeof db,
		actor: Actor,
	) => Promise<T>,
) => run((actor) => fn(accountService, db, actor));
// Pass on a refusal written for the administrator. Everything else stays generic.
export async function explain(
	change: () => Promise<{ ok: boolean }>,
): Promise<{ ok: boolean; message?: string; shared?: boolean }> {
	try {
		return await change();
	} catch (error) {
		if (error instanceof RegisterError)
			return {
				ok: false,
				message: error.message,
				shared: error instanceof SharedAddress,
			};
		throw error;
	}
}
