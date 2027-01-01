import { createFileRoute } from "@tanstack/react-router";
import { loadPage, PublicPage, pageHead } from "#/features/site/public-page";

export const Route = createFileRoute("/resale")({
	loader: () => loadPage("resale"),
	head: pageHead,
	component: () => <PublicPage site={Route.useLoaderData()} name="resale" />,
});
