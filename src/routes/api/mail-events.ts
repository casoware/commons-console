import { createFileRoute } from "@tanstack/react-router";
import { mailEvents } from "#/features/mail/events.server";
export const Route = createFileRoute("/api/mail-events")({
	server: { handlers: { GET: ({ request }) => mailEvents(request) } },
});
