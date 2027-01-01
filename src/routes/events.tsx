import { createFileRoute } from "@tanstack/react-router";
import { loadPage, PublicPage, pageHead } from "#/features/site/public-page";

export const Route = createFileRoute("/events")({
	loader: () => loadPage("events"),
	head: pageHead,
	component: () => <PublicPage site={Route.useLoaderData()} name="events" />,
});
