import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { type Actor, requireActor } from "#/features/access/access.server";
import { refused } from "#/lib/public-error";
import { resident } from "./households.server";
import { createRegister } from "./register.server";
import { updateHousehold } from "./residents.server";

const register = {
	...createRegister(db),
	resident: (actor: Actor) => resident(db, actor),
	updateHousehold: (actor: Actor, data: unknown) =>
		updateHousehold(db, actor, data),
};
export async function request<T>(
	operation: (service: typeof register, actor: Actor) => Promise<T>,
) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await operation(register, await requireActor(getRequestHeaders()));
	} catch (error) {
		throw refused(error, "Property register unavailable");
	}
}
