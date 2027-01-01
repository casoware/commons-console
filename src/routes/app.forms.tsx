import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useLocation } from "@tanstack/react-router";
import { z } from "zod";
import {
	PageHeader,
	Section,
	SectionGroup,
	SectionLink,
} from "#/components/section";
import { Quarantine, useQuarantine } from "#/features/forms/quarantine";
import {
	Requests,
	type SubmissionState,
	submissionStates,
	useRequests,
} from "#/features/forms/review";
import { FormsList } from "#/features/site/published";
import { availableForms } from "#/features/site/site.functions";
import { Workspace } from "#/features/site/workspace";

const states = Object.keys(submissionStates) as [
	SubmissionState,
	...SubmissionState[],
];
export const Route = createFileRoute("/app/forms")({
	staticData: { section: true },
	validateSearch: z.object({
		view: z
			.enum(["open", "submissions", "mine", "aside", "editor"])
			.optional()
			.catch(undefined),
		state: z.enum(states).optional().catch(undefined),
		submission: z.uuid().optional(),
	}),
	component: Forms,
});
function Forms() {
	const { user, access } = Route.useRouteContext();
	const record = useLocation({ select: (at) => at.state.record });
	const search = Route.useSearch();
	const { state } = search;
	const submission = record ?? search.submission;
	const view = search.view ?? (submission ? "submissions" : "open");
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
				submissions: requests.length,
				mine: held.filter((row) => row.canTake).length,
				aside,
			}}
			countLabel="submissions"
			nav={
				requests.length > 0 && (
					<SectionGroup title="Submissions by state">
						{states.map((key) => (
							<SectionLink
								key={key}
								to="/app/forms"
								search={{ view: "submissions", state: key }}
								current={view === "submissions" && state === key}
								count={requests.filter((row) => row.status === key).length}
								countLabel="submissions"
							>
								{submissionStates[key]}
							</SectionLink>
						))}
					</SectionGroup>
				)
			}
		>
			<div className="min-w-0 space-y-4 text-sm">
				<PageHeader
					detail={view === "submissions" && state && submissionStates[state]}
				/>
				{view === "open" && <OpenForms scope={scope} />}
				{view === "aside" && reviews && (
					<Quarantine key={`quarantine-${scope}`} scope={scope} />
				)}
				{(view === "submissions" || (view === "mine" && reviews)) && (
					<Requests
						key={`${scope} ${submission}`}
						scope={scope}
						userId={user.id}
						initial={submission}
						state={view === "submissions" ? state : undefined}
						mine={view === "mine"}
					/>
				)}
				{view === "editor" && has("forms.manage") && (
					<Workspace forms scope={scope} />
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
