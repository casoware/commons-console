import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { db } from "#/db";
import { requireActor } from "#/features/access/access.server";
import { store } from "#/features/vendors/evidence.server";

export const Route = createFileRoute("/api/vendor-record")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				try {
					return await store.downloadRecord(
						db,
						await requireActor(request.headers),
						z.uuid().parse(new URL(request.url).searchParams.get("id")),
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
