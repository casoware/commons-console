import { createFileRoute } from "@tanstack/react-router";

// `/app/billing` alone. Without this it would be a record without a reference.
export const Route = createFileRoute("/app/billing/")({});
