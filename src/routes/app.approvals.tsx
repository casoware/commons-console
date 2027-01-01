import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "#/components/section";
import { Approvals } from "#/features/properties/approvals";

export const Route = createFileRoute("/app/approvals")({
	component: ApprovalsPage,
});
function ApprovalsPage() {
	const { user, access } = Route.useRouteContext();
	return (
		<div className="min-w-0 space-y-5">
			<PageHeader
				title="Approvals"
				detail="What people ask the board about their homes"
			/>
			<Approvals scope={`${user.id} ${access.officeId}`} />
		</div>
	);
}
