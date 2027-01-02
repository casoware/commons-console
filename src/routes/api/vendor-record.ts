import { createFileRoute } from "@tanstack/react-router";
import { db } from "#/db";
import { requireActor } from "#/features/access/access.server";
import { askedFor } from "#/features/references/references.server";
import { store } from "#/features/vendors/evidence.server";

export const Route = createFileRoute("/api/vendor-record")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				try {
					return await store.downloadRecord(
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
