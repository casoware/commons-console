import { randomBytes } from "node:crypto";
import {
	getCookie,
	getRequestHeaders,
	setCookie,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { env } from "#/env";
import { requireActor } from "#/features/access/access.server";
import { fromOwnPage } from "#/lib/origin.server";
import { admit, tooMany } from "../protection/guard.server";
import { createIntake } from "./intake.server";

const service = createIntake(db);
// A random value that ties a form to the browser it was opened in. It says
// nothing about the visitor and ends with the browser session.
const secure = env.NODE_ENV === "production";
const visitorCookie = secure ? "__Host-visitor" : "visitor";
function visitor() {
	const known = getCookie(visitorCookie);
	if (known && /^[\w-]{43}$/.test(known)) return known;
	const value = randomBytes(32).toString("base64url");
	setCookie(visitorCookie, value, {
		httpOnly: true,
		path: "/",
		sameSite: "strict",
		secure,
	});
	return value;
}
export async function open(reference: string) {
	setResponseHeader("Cache-Control", "private, no-store");
	const actor = await requireActor(getRequestHeaders()).catch(() => null);
	const id = await currentForm(db, actor, reference);
	return id ? service.open(actor, id, actor ? null : visitor()) : null;
}
export async function submit({ request }: { request: Request }) {
	const headers = { "Cache-Control": "private, no-store" };
	if (!fromOwnPage(request))
		return new Response(null, { headers, status: 403 });
	const actor = await requireActor(request.headers).catch(() => null);
	const limited = await admit(db, "form", request, actor?.userId);
	if (limited) return limited;
	const result = await service.submit(
		actor,
		request,
		actor ? null : (getCookie(visitorCookie) ?? null),
	);
	if (result.ok) {
		const { id, createdAt } = result.receipt;
		const reference = await referenceFor(db, id);
		return Response.json(
			{ ok: true, receipt: { reference, createdAt } },
			{ status: 201, headers },
		);
	}
	const { ok, message, wait } = result;
	return wait
		? tooMany(wait, message)
		: Response.json({ ok, message }, { status: 400, headers });
}

import type { Actor } from "#/features/access/access.server";
import { report } from "#/lib/fault.server";
import { refused } from "#/lib/public-error";
import { referenceFor } from "../references/references.server";
import { currentForm } from "../site/site.server";
import { createQuarantine } from "./quarantine.server";
import { createReview } from "./review.server";
import { destinations, notifiable } from "./routing.server";

const review = createReview(db);
export async function withReview<T>(
	operation: (service: typeof review, actor: Actor) => Promise<T>,
) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await operation(review, await requireActor(getRequestHeaders()));
	} catch (error) {
		throw refused(error, "Submission unavailable");
	}
}
export const quarantine = createQuarantine(db);
export async function choices(permission: "forms.assign" | "forms.manage") {
	return withReview((_, actor) => destinations(db, actor, permission));
}
export async function reviewerChoices(route: string) {
	return withReview(async (_, actor) =>
		(await notifiable(db, actor, route)).map(({ id, name, email }) => ({
			id,
			label: `${name} · ${email}`,
		})),
	);
}
export async function followup(input: unknown) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await review.external(input);
	} catch (error) {
		report(error, "follow up");
		return null;
	}
}
export async function delivery({ request }: { request: Request }) {
	try {
		return await review.file(await requireActor(request.headers), request);
	} catch {
		return new Response(null, {
			status: 404,
			headers: { "Cache-Control": "private, no-store" },
		});
	}
}
