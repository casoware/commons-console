import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { requireActor } from "../access/access.server";
import { change } from "./ballot.server";
import { dashboard, summary } from "./dashboard.server";

function actor() {
	setResponseHeader("Cache-Control", "private, no-store");
	return requireActor(getRequestHeaders());
}
export const read = async () => dashboard(db, await actor());
export const upcoming = async () => summary(db, await actor());
export const submit = async (input: unknown) =>
	change(db, await actor(), input);
