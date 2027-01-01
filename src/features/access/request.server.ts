import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { isPublic, refused } from "#/lib/public-error";
import { type Actor, requireActor } from "./access.server";
import { changeAccount, listAccounts } from "./accounts.server";
import { applyPreset, changePreset, previewPreset } from "./presets.server";
import { createRegister } from "./register.server";
import { dueDecisions } from "./review.server";
import { SharedAddress } from "./shared.server";

const service = createRegister(db);
async function run<T>(work: (actor: Actor) => Promise<T>) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await work(await requireActor(getRequestHeaders()));
	} catch (error) {
		throw refused(error, "Access register unavailable");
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
export const reviews = () => run((actor) => dueDecisions(db, actor));
const presetService = { applyPreset, changePreset, previewPreset };
export const presets = <T>(
	fn: (
		s: typeof presetService,
		database: typeof db,
		actor: Actor,
	) => Promise<T>,
) => run((actor) => fn(presetService, db, actor));
// Pass on a refusal written for the administrator. Everything else stays generic.
type Reply = { ok: boolean; message?: string; shared?: boolean };
export async function explain<T extends Reply>(
	change: () => Promise<T>,
): Promise<Partial<T> & Reply> {
	try {
		return await change();
	} catch (error) {
		if (isPublic(error)) {
			const refusal: Reply = {
				ok: false,
				message: error.message,
				shared: error instanceof SharedAddress,
			};
			return refusal as Partial<T> & Reply;
		}
		throw error;
	}
}
