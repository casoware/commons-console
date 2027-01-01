import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useLocation } from "@tanstack/react-router";
import { z } from "zod";
import { Quarantine } from "#/features/forms/quarantine";
import { Requests } from "#/features/forms/review";
import { FormsList, heading, panel } from "#/features/site/published";
import { availableForms } from "#/features/site/site.functions";
import { Workspace } from "#/features/site/workspace";
export const Route = createFileRoute("/app/forms")({
	validateSearch: z.object({ submission: z.uuid().optional() }),
	component: Forms,
});
function Forms() {
	const { user, access } = Route.useRouteContext();
	const record = useLocation({ select: (at) => at.state.record });
	const scope = access.officeId ?? user.id;
	const query = useQuery({
		queryKey: ["available-forms", scope],
		queryFn: () => availableForms(),
		gcTime: 0,
		retry: false,
	});
	return (
		<div className="min-w-0 space-y-4">
			<section className={panel}>
				<h1 className={heading}>Forms</h1>
				{query.isPending ? (
					"Loading forms…"
				) : query.isError ? (
					"Forms unavailable."
				) : query.data.entries.length ? (
					<FormsList entries={query.data.entries} />
				) : (
					"No open forms."
				)}
			</section>
			{(access.actions.includes("forms.review") ||
				access.actions.includes("forms.assign")) && (
				<Quarantine key={`quarantine-${scope}`} scope={scope} />
			)}
			<Requests
				key={scope}
				scope={scope}
				userId={user.id}
				initial={Route.useSearch().submission ?? record}
			/>
			{access.actions.includes("forms.manage") && (
				<Workspace forms scope={scope} />
			)}
		</div>
	);
}
