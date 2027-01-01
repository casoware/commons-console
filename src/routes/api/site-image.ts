import { createFileRoute } from "@tanstack/react-router";
import { imageRequest } from "#/features/site/request.server";

export const Route = createFileRoute("/api/site-image")({
	server: { handlers: { GET: imageRequest, POST: imageRequest } },
});
