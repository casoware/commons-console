import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { db } from "#/db";
import { env } from "#/env";
import { requireActor } from "#/features/access/access.server";
import { downloadStatement } from "#/features/forms/processing.server";
export const Route = createFileRoute("/api/closing-statement")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				try {
					if (
						request.headers.get("Origin") !== new URL(env.APP_BASE_URL).origin
					)
						throw new Error();
					const { id, token } = z
						.strictObject({
							id: z.uuid(),
							token: z
								.string()
								.regex(/^[a-f0-9]{64}$/)
								.nullable(),
						})
						.parse(await request.json());
					return await downloadStatement(
						db,
						id,
						token,
						token ? null : await requireActor(request.headers),
					);
				} catch {
					return new Response(null, {
						status: 404,
						headers: { "Cache-Control": "private, no-store" },
					});
				}
			},
		},
	},
});
