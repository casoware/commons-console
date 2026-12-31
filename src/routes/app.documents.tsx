import { createFileRoute } from "@tanstack/react-router";
import { Library } from "#/features/documents/library";
export const Route = createFileRoute("/app/documents")({
	component: DocumentsPage,
});
function DocumentsPage() {
	const { user, access } = Route.useRouteContext();
	return (
		<Library
			key={access.officeId ?? user.id}
			userId={user.id}
			officeId={access.officeId}
			canExport={access.actions.includes("documents.export")}
		/>
	);
}
