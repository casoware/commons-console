import { createFileRoute } from "@tanstack/react-router";
import { Library } from "#/features/documents/library";
import { PublicScreen } from "#/features/site/shell";
import { siteFrame } from "#/features/site/site.functions";
export const Route = createFileRoute("/records")({
	loader: () => siteFrame(),
	component: Records,
});
function Records() {
	return (
		<PublicScreen frame={Route.useLoaderData()} current="/documents">
			<Library />
		</PublicScreen>
	);
}
