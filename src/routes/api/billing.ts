import { createFileRoute } from "@tanstack/react-router";
import { downloadBilling } from "#/features/billing/files.server";

export const Route = createFileRoute("/api/billing")({
	server: { handlers: { GET: downloadBilling } },
});
