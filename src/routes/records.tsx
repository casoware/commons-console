import { createFileRoute, Outlet } from "@tanstack/react-router";
import { PublicScreen } from "#/features/site/shell";
import { siteFrame } from "#/features/site/site.functions";

export const Route = createFileRoute("/records")({
	loader: () => siteFrame(),
	component: Records,
});
function Records() {
	return (
		<PublicScreen frame={Route.useLoaderData()} current="/documents">
			<Outlet />
		</PublicScreen>
	);
}
