import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { refused } from "#/lib/public-error";
import { requireActor } from "../access/access.server";
import type { Command, Query } from "./input";
import { change, panel } from "./links.server";
export async function load(input: Query) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await panel(db, await requireActor(getRequestHeaders()), input);
	} catch (error) {
		throw refused(error, "Correspondence unavailable");
	}
}
export async function save(input: Command) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await change(db, await requireActor(getRequestHeaders()), input);
	} catch (error) {
		throw refused(error, "Check access and refresh.");
	}
}
