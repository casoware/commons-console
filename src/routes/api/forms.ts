import { createFileRoute } from "@tanstack/react-router";
import { submit } from "#/features/forms/request.server";
export const Route = createFileRoute("/api/forms")({
	server: { handlers: { POST: submit } },
});
