import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { report } from "#/lib/fault.server";
import { requireActor } from "../access/access.server";
import { explanation } from "../meetings/meetings.server";
import { change } from "./ballot.server";
import { dashboard, summary } from "./dashboard.server";

function actor() {
	setResponseHeader("Cache-Control", "private, no-store");
	return requireActor(getRequestHeaders());
}
export const read = async () => dashboard(db, await actor());
export const upcoming = async () => summary(db, await actor());
export async function submit(input: unknown) {
	try {
		return {
			ok: true as const,
			id: (await change(db, await actor(), input)) ?? null,
		};
	} catch (error) {
		report(error, "update vote");
		return { ok: false as const, message: explanation(error) };
	}
}
