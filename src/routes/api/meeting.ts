import { createFileRoute } from "@tanstack/react-router";
import { download } from "#/features/meetings/packet.server";
export const Route = createFileRoute("/api/meeting")({
	server: { handlers: { GET: download } },
});
