import { createFileRoute } from "@tanstack/react-router";
import { sql } from "drizzle-orm";
import { db } from "#/db";
import { captureHealthFailure } from "#/integrations/observability/http.server";
import { serviceMetadata } from "#/integrations/observability/runtime.server";
import { throughProxy } from "#/lib/client-address.server";

export const Route = createFileRoute("/api/health")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				// The versions are for the operator, who can ask past the proxy.
				const metadata = throughProxy(request) ? {} : serviceMetadata();
				try {
					await db.execute(sql`select 1`);
					return Response.json({
						status: "ok",
						...metadata,
						checks: { database: "ok" },
					});
				} catch (error) {
					captureHealthFailure(error);
					return Response.json(
						{
							status: "unhealthy",
							...metadata,
							checks: { database: "failed" },
						},
						{ status: 503 },
					);
				}
			},
		},
	},
});
