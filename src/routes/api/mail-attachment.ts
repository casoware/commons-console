import { createFileRoute } from "@tanstack/react-router";
import { db } from "#/db";
import { requireActor } from "#/features/access/access.server";
import { store } from "#/features/mail/attachments.server";
import { askedFor } from "#/features/references/references.server";

export const Route = createFileRoute("/api/mail-attachment")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				try {
					return await store.download(
						db,
						await requireActor(request.headers),
						await askedFor(db, request, "FILE"),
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
