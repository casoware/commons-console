import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { requireActor } from "#/features/access/access.server";
import {
	desk,
	feed,
	update as saveNotice,
	unsubscribe,
} from "../communications/notices.server";
import { calendar, update, workspace } from "./meetings.server";

function actor() {
	setResponseHeader("Cache-Control", "private, no-store");
	return requireActor(getRequestHeaders());
}
export const readEvents = async () => {
	const a = await actor();
	return { ...(await workspace(db, a)), notices: await feed(db, a) };
};
export const readDesk = async () => desk(db, await actor());
export const changeEvent = async (input: unknown) =>
	update(db, await actor(), input);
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
