import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { env } from "#/env";
import { requireActor } from "#/features/access/access.server";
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
	if (request.headers.get("origin") !== new URL(env.APP_BASE_URL).origin)
		return new Response(null, { headers, status: 403 });
	const result = await service.submit(
		await requireActor(request.headers).catch(() => null),
		request,
	);
	return Response.json(result, { status: result.ok ? 201 : 400, headers });
}
