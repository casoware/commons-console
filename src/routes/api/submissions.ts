import { createFileRoute } from "@tanstack/react-router";
import { delivery } from "#/features/forms/request.server";
export const Route = createFileRoute("/api/submissions")({
	server: { handlers: { GET: delivery } },
});
