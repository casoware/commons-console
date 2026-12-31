import { createFileRoute } from "@tanstack/react-router";
import { delivery } from "#/features/custody/request.server";
export const Route = createFileRoute("/api/custody")({
	server: { handlers: { GET: delivery } },
});
