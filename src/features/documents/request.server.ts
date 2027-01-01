import { db } from "#/db";
import { env } from "#/env";
import { requireActor } from "#/features/access/access.server";
import { createDocuments } from "./documents.server";
import { DocumentRefusal } from "./publications.server";

export const library = createDocuments(db);
export async function documentActor(headers: Headers) {
	return requireActor(headers).catch(() => null);
}

// Pass on a refusal written for the reader. Everything else stays generic.
export async function explain(change: () => Promise<unknown>) {
	try {
		await change();
		return { ok: true as const };
	} catch (error) {
		return {
			ok: false as const,
			message:
				error instanceof DocumentRefusal
					? error.message
					: "The change was not saved. Refresh and try again.",
		};
	}
}

export async function documentRequest({ request }: { request: Request }) {
	const headers = { "Cache-Control": "private, no-store" };
	try {
		if (
			request.method === "POST" &&
			request.headers.get("Origin") !== new URL(env.APP_BASE_URL).origin
		)
			return new Response(null, { status: 403, headers });
		const actor = await documentActor(request.headers);
		if (!actor && request.method === "POST")
			return new Response(null, { status: 401, headers });
		return await library.handle(actor, request);
	} catch {
		return new Response(null, { status: 503, headers });
	}
}
