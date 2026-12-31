import { createFileRoute } from "@tanstack/react-router";
import { voteEvents } from "#/features/voting/events.server";
export const Route = createFileRoute("/api/vote-events")({
	server: { handlers: { GET: ({ request }) => voteEvents(request) } },
});
