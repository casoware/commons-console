import { createFileRoute } from "@tanstack/react-router";
import { loadPage, PublicPage, pageHead } from "#/features/site/public-page";

export const Route = createFileRoute("/news")({
	loader: () => loadPage("news"),
	head: pageHead,
	component: () => <PublicPage site={Route.useLoaderData()} name="news" />,
});
