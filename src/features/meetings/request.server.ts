import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { requireActor } from "#/features/access/access.server";
import { report } from "#/lib/fault.server";
import {
	desk,
	feed,
	update as saveNotice,
	unsubscribe,
} from "../communications/notices.server";
import { calendar, explanation, update, workspace } from "./meetings.server";

function actor() {
	setResponseHeader("Cache-Control", "private, no-store");
	return requireActor(getRequestHeaders());
}
export const readEvents = async () => {
	const a = await actor();
	return { ...(await workspace(db, a)), notices: await feed(db, a) };
};
export const readDesk = async () => desk(db, await actor());
export async function changeEvent(input: unknown) {
	try {
		await update(db, await actor(), input);
		return { ok: true as const };
	} catch (error) {
		report(error, "update event");
		return { ok: false as const, message: explanation(error) };
	}
}
export const changeNotice = async (input: unknown) =>
	saveNotice(db, await actor(), input);
export async function dashboard() {
	const a = await actor();
	return { events: await calendar(db, a), notices: await feed(db, a) };
}
export async function stop(token: string) {
	setResponseHeader("Cache-Control", "private, no-store");
	return unsubscribe(db, token);
}
