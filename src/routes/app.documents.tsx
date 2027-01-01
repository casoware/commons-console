import { createFileRoute, useParams } from "@tanstack/react-router";
import { librarySearch } from "#/features/documents/address";
import { Library } from "#/features/documents/library";

// The page is here and not in the route below, so that the tree keeps its state
// while the address goes from folder to folder.
export const Route = createFileRoute("/app/documents")({
	staticData: { section: true },
	validateSearch: librarySearch,
	component: DocumentsPage,
});
function DocumentsPage() {
	const { user, access } = Route.useRouteContext();
	const path = useParams({ strict: false, select: (at) => at._splat });
	const scope = `${user.id} ${access.officeId}`;
	return (
		<Library key={scope} scope={scope} path={path} search={Route.useSearch()} />
	);
}
