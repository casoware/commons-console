import { createFileRoute } from "@tanstack/react-router";

// `/app/access` alone. Without this it would be a record without a reference.
export const Route = createFileRoute("/app/access/")({});
