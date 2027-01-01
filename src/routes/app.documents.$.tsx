import { createFileRoute } from "@tanstack/react-router";

// The folder or document that `/app/documents` shows.
export const Route = createFileRoute("/app/documents/$")({});
