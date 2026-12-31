import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { requireActor } from "../access/access.server";
import { save, status } from "./status.server";

function actor() {
	setResponseHeader("Cache-Control", "private, no-store");
	return requireActor(getRequestHeaders());
}
export const read = async () => status(db, await actor());
export const submit = async (input: unknown) => save(db, await actor(), input);
