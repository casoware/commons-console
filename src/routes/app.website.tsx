import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { pageList } from "#/features/site/pages";
import { views, Website } from "#/features/site/website";

export const Route = createFileRoute("/app/website")({
	staticData: { section: true },
	validateSearch: z.object({
		view: z
			.enum(Object.keys(views) as [keyof typeof views])
			.optional()
			.catch(undefined),
		page: z.enum(pageList).optional().catch(undefined),
	}),
	component: WebsiteEditor,
});
function WebsiteEditor() {
	const { user, access } = Route.useRouteContext();
	const { view = "pages", page = "home" } = Route.useSearch();
	if (!access.actions.includes("site.publish"))
		return <p>Website editor unavailable.</p>;
	return <Website view={view} page={page} scope={access.officeId ?? user.id} />;
}
