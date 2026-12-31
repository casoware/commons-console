import { createFileRoute } from "@tanstack/react-router";
import { migrationRequest } from "#/features/migration/request.server";
export const Route = createFileRoute("/api/migration-source")({
	server: { handlers: { GET: migrationRequest, POST: migrationRequest } },
});
