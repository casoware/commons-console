import { createFileRoute } from "@tanstack/react-router";
import { downloadOwnership } from "#/features/ownership/request.server";
export const Route = createFileRoute("/api/ownership")({
	server: { handlers: { GET: downloadOwnership } },
});
