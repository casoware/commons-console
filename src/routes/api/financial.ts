import { createFileRoute } from "@tanstack/react-router";
import { downloadReport } from "#/features/reports/export.server";
export const Route = createFileRoute("/api/financial")({
	server: { handlers: { GET: downloadReport } },
});
