import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { PageHeader, Section } from "#/components/section";
import { Changes } from "#/features/ownership/changes";
import { Homes, homeFilters } from "#/features/ownership/homes";
import { readOwnership } from "#/features/ownership/ownership.functions";
import {
	Entity,
	Instruments,
	Land,
	NewInstrument,
	NewLand,
} from "#/features/ownership/records";
import { alertTag } from "#/features/ownership/view";

const tabs = ["homes", "changes", "documents", "land", "record"] as const;
export const Route = createFileRoute("/app/ownership")({
	validateSearch: z.object({
		tab: z.enum(tabs).optional().catch(undefined),
		// Which homes.
		show: z.enum(homeFilters).optional().catch(undefined),
	}),
	staticData: { section: true },
	gcTime: 0,
	preload: false,
	component: OwnershipPage,
});
function OwnershipPage() {
	const { user, access } = Route.useRouteContext();
	const { tab = "homes", show = "all" } = Route.useSearch();
	const query = useQuery({
		queryKey: ["ownership", user.id + access.officeId, "all"],
		queryFn: () => readOwnership(),
		retry: false,
		gcTime: 0,
	});
	const { data } = query;
	return (
		<Section
			at={tab}
			counts={{
				changes: data?.changes.filter(
					(h) => h.pending || h.unclear || h.questions.length,
				).length,
			}}
			countLabel="homes to settle"
		>
			{query.isError ? (
				<p role="alert">Your office cannot open the ownership records.</p>
			) : !data ? (
				<p role="status">Loading ownership records…</p>
			) : (
				<div className="grid min-w-0 gap-4 text-sm">
					<PageHeader>
						{data.rights.edit && tab === "documents" && (
							<NewInstrument data={data} />
						)}
						{data.rights.edit && tab === "land" && <NewLand />}
					</PageHeader>
					{data.overdue && tab !== "record" && (
						<p>
							<Link
								to="/app/ownership"
								search={{ tab: "record" }}
								className={`${alertTag} underline`}
							>
								Check the address for legal papers
							</Link>
						</p>
					)}
					{tab === "homes" && <Homes data={data} show={show} />}
					{tab === "changes" && (
						<Changes data={data} refresh={() => query.refetch()} />
					)}
					{tab === "documents" && <Instruments data={data} />}
					{tab === "land" && <Land data={data} />}
					{tab === "record" && (
						<Entity key={`${data.entity?.revision ?? 0}`} data={data} />
					)}
				</div>
			)}
		</Section>
	);
}
