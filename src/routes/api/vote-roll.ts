import { createFileRoute } from "@tanstack/react-router";
import { getVoterList } from "#/features/voting/voters.server";
export const Route = createFileRoute("/api/vote-roll")({
	server: { handlers: { GET: getVoterList } },
});
