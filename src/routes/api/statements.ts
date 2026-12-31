import { createFileRoute } from "@tanstack/react-router";
import { handleStatement } from "#/features/accounting/statement-request.server";

export const Route = createFileRoute("/api/statements")({
	server: { handlers: { GET: handleStatement, POST: handleStatement } },
});
