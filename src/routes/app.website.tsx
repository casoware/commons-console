import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { pageIn, useOpenRecord } from "#/features/references/record";
import { pageList } from "#/features/site/pages";
import { type View, views, Website } from "#/features/site/website";

const names = Object.keys(views) as [View, ...View[]];
export const Route = createFileRoute("/app/website")({
	staticData: { section: true },
	validateSearch: z.object({
		view: z.enum(names).optional().catch(undefined),
		page: z.enum(pageList).optional().catch(undefined),
		// An earlier version of a post, beside its reference.
		version: z.int().positive().optional().catch(undefined),
	}),
	component: WebsiteEditor,
});
function WebsiteEditor() {
	const { user, access } = Route.useRouteContext();
	const { page = "home", version, ...asked } = Route.useSearch();
	const view = pageIn(names, asked.view, useOpenRecord()) ?? "pages";
	if (!access.actions.includes("site.publish"))
		return <p>Website editor unavailable.</p>;
	return (
		<Website
			view={view}
			page={page}
			version={version}
			scope={access.officeId ?? user.id}
		/>
	);
}
