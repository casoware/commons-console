import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { requireActor } from "#/features/access/access.server";
import { feed } from "../communications/notices.server";
import { calendar } from "../meetings/meetings.server";
import { published, update, workspace } from "./site.server";
export function headers() {
	setResponseHeader("Cache-Control", "private, no-store");
	return getRequestHeaders();
}
export async function read() {
	headers();
	return {
		...(await published(db)),
		events: await calendar(db, null),
		notices: await feed(db, null),
	};
}
export async function available() {
	return published(db, await requireActor(headers()));
}
export async function edit(forms: boolean) {
	return workspace(db, await requireActor(headers()), forms);
}
export async function save(forms: boolean, data: unknown) {
	return update(db, await requireActor(headers()), forms, data);
}
