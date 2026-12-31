import { createFileRoute } from "@tanstack/react-router";
import { documentRequest } from "#/features/documents/request.server";

export const Route = createFileRoute("/api/documents")({
	server: { handlers: { GET: documentRequest, POST: documentRequest } },
});
