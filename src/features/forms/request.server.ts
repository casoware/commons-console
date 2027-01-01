import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { requireActor } from "#/features/access/access.server";
import { fromOwnPage } from "#/lib/origin.server";
import { createIntake } from "./intake.server";

const service = createIntake(db);
export async function open(id: string) {
	setResponseHeader("Cache-Control", "private, no-store");
	return service.open(
		await requireActor(getRequestHeaders()).catch(() => null),
		id,
	);
}
export async function submit({ request }: { request: Request }) {
	const headers = { "Cache-Control": "private, no-store" };
	if (!fromOwnPage(request))
		return new Response(null, { headers, status: 403 });
	const result = await service.submit(
		await requireActor(request.headers).catch(() => null),
		request,
	);
	return Response.json(result, { status: result.ok ? 201 : 400, headers });
}

import type { Actor } from "#/features/access/access.server";
import { createReview } from "./review.server";
import { destinations, notifiable } from "./routing.server";

const review = createReview(db);
export async function withReview<T>(
	operation: (service: typeof review, actor: Actor) => Promise<T>,
) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await operation(review, await requireActor(getRequestHeaders()));
	} catch {
		throw new Error("Submission unavailable");
	}
}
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
	} catch {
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
