import { createFileRoute } from "@tanstack/react-router";
import { download } from "#/features/communications/mailing.server";

export const Route = createFileRoute("/api/mailing")({
	server: { handlers: { GET: download } },
});
