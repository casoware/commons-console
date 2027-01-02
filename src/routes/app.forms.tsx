import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { Filter, PageHeader, Section, Toolbar } from "#/components/section";
import { Quarantine, useQuarantine } from "#/features/forms/quarantine";
import {
	Requests,
	type SubmissionState,
	submissionStates,
	useRequests,
} from "#/features/forms/review";
import { pageIn, useOpenRecord } from "#/features/references/record";
import { FormsList } from "#/features/site/published";
import { availableForms } from "#/features/site/site.functions";
import { Workspace } from "#/features/site/workspace";

const states = Object.keys(submissionStates) as [
	SubmissionState,
	...SubmissionState[],
];
const views = ["open", "submissions", "mine", "aside", "editor"] as const;
export const Route = createFileRoute("/app/forms")({
	staticData: { section: true },
	validateSearch: z.object({
		view: z.enum(views).optional().catch(undefined),
		state: z.enum(states).optional().catch(undefined),
		// An earlier version of a form, beside its reference.
		version: z.int().positive().optional().catch(undefined),
	}),
	component: Forms,
});
function Forms() {
	const { user, access } = Route.useRouteContext();
	const search = Route.useSearch();
	const { state } = search;
	const navigate = useNavigate();
	const view = pageIn(views, search.view, useOpenRecord()) ?? "open";
	const scope = access.officeId ?? user.id;
	const has = (right: (typeof access.actions)[number]) =>
		access.actions.includes(right);
	const reviews = has("forms.review") || has("forms.assign");
	const requests = useRequests(scope).data ?? [];
	const aside = useQuarantine(scope, reviews).data?.length;
	const held = requests.filter((row) => row.handler?.id === user.id);
	return (
		<Section
			at={view}
			counts={{
				mine: held.filter((row) => row.canTake).length,
				aside,
			}}
			countLabel="submissions"
		>
			<div className="min-w-0 space-y-4 text-sm">
				{view !== "editor" && <PageHeader />}
				{view === "submissions" && requests.length > 0 && (
					<Toolbar label="Submissions" className="pb-2">
						<Filter
							label="State"
							value={state ?? ""}
							choices={[
								{ id: "" as const, label: "All", count: requests.length },
								...states.map((key) => ({
									id: key,
									label: submissionStates[key],
									count: requests.filter((row) => row.status === key).length,
								})),
							]}
							onChange={(key) =>
								void navigate({
									to: "/app/forms",
									search: { view, state: key || undefined },
								})
							}
						/>
					</Toolbar>
				)}
				{view === "open" && <OpenForms scope={scope} />}
				{view === "aside" && reviews && (
					<Quarantine key={`quarantine-${scope}`} scope={scope} />
				)}
				{(view === "submissions" || (view === "mine" && reviews)) && (
					<Requests
						key={scope}
						scope={scope}
						userId={user.id}
						state={view === "submissions" ? state : undefined}
						mine={view === "mine"}
					/>
				)}
				{view === "editor" && has("forms.manage") && (
					<Workspace forms scope={scope} version={search.version} />
				)}
			</div>
		</Section>
	);
}
function OpenForms({ scope }: { scope: string }) {
	const query = useQuery({
		queryKey: ["available-forms", scope],
		queryFn: () => availableForms(),
		gcTime: 0,
		retry: false,
	});
	if (query.isPending) return <p role="status">Loading forms…</p>;
	if (query.isError) return <p role="alert">Forms unavailable.</p>;
	return query.data.entries.length ? (
		<FormsList entries={query.data.entries} />
	) : (
		<p>No open forms.</p>
	);
}
