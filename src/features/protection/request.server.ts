import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { db } from "#/db";
import { type Actor, requireActor } from "../access/access.server";
import type { Database } from "./limiter.server";
import { readProtection, saveProtection } from "./settings.server";

const service = { readProtection, saveProtection };
export async function request<T>(
	work: (
		s: typeof service,
		database: Database,
		actor: Actor,
		incoming: Request,
	) => Promise<T>,
) {
	setResponseHeader("Cache-Control", "private, no-store");
	const incoming = getRequest();
	try {
		return await work(
			service,
			db,
			await requireActor(incoming.headers),
			incoming,
		);
	} catch {
		throw new Error("Request limits unavailable");
	}
}
