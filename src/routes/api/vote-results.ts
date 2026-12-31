import { createFileRoute } from "@tanstack/react-router";
import { getResults } from "#/features/voting/export.server";
export const Route = createFileRoute("/api/vote-results")({
	server: { handlers: { GET: getResults } },
});
