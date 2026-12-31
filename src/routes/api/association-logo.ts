import { createFileRoute } from "@tanstack/react-router";
import { requireActor } from "#/features/access/access.server";
import { service } from "#/features/association/request.server";

export const Route = createFileRoute("/api/association-logo")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				try {
					const response = await service.logo(
						await requireActor(request.headers),
					);
					if (response) return response;
				} catch {}
				return new Response(null, {
					status: 404,
					headers: { "Cache-Control": "private, no-store" },
				});
			},
		},
	},
});
