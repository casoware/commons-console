import { createFileRoute } from "@tanstack/react-router";
import { Workspace } from "#/features/site/workspace";
export const Route = createFileRoute("/app/website")({ component: Website });
function Website() {
	const { user, access } = Route.useRouteContext();
	if (!access.actions.includes("site.publish"))
		return <p>Website editor unavailable.</p>;
	return <Workspace forms={false} scope={access.officeId ?? user.id} />;
}
