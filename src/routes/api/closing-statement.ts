import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { db } from "#/db";
import { requireActor } from "#/features/access/access.server";
import { downloadStatement } from "#/features/forms/processing.server";
import { admit } from "#/features/protection/guard.server";
import { fromOwnPage } from "#/lib/origin.server";
export const Route = createFileRoute("/api/closing-statement")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				try {
					if (!fromOwnPage(request)) throw new Error();
					const limited = await admit(db, "lookup", request);
					if (limited) return limited;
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
