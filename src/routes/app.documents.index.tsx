import { createFileRoute } from "@tanstack/react-router";

// Without it `/app/documents` would count as an address below itself.
export const Route = createFileRoute("/app/documents/")({});
