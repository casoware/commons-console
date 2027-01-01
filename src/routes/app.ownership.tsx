import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { button } from "#/features/accounting/style";
import { Changes } from "#/features/ownership/changes";
import { Homes } from "#/features/ownership/homes";
import { readOwnership } from "#/features/ownership/ownership.functions";
import { Entity, Instruments, Land } from "#/features/ownership/records";
import { alertTag } from "#/features/ownership/view";

const tabs = {
	homes: "Homes",
	changes: "Roster changes",
	documents: "Recorded documents",
	land: "Association land",
	record: "Association record",
};
type Tab = keyof typeof tabs;
export const Route = createFileRoute("/app/ownership")({
	validateSearch: z.object({
		tab: z.enum(Object.keys(tabs) as [Tab, ...Tab[]]).optional(),
	}),
	gcTime: 0,
	preload: false,
	component: OwnershipPage,
});
function OwnershipPage() {
	const { user, access } = Route.useRouteContext();
	const { tab = "homes" } = Route.useSearch();
	const query = useQuery({
		queryKey: ["ownership", user.id + access.officeId, "all"],
		queryFn: () => readOwnership(),
		retry: false,
		gcTime: 0,
	});
	const { data } = query;
	if (query.isError)
		return <p role="alert">Your office cannot open the ownership records.</p>;
	if (!data) return <p role="status">Loading ownership records…</p>;
	const counts: Partial<Record<Tab, number>> = {
		changes: data.changes.filter(
			(h) => h.pending || h.unclear || h.questions.length,
		).length,
	};
	return (
		<section className="grid min-w-0 gap-4 text-sm">
			<h1 className="text-2xl font-semibold">Ownership</h1>
			<nav aria-label="Ownership" className="flex min-w-0 flex-wrap gap-2">
				{(Object.keys(tabs) as Tab[]).map((key) => (
					<Link
						key={key}
						to="/app/ownership"
						search={{ tab: key }}
						aria-current={tab === key ? "page" : undefined}
						className={`${button} ${tab === key ? "bg-muted" : ""}`}
					>
						{tabs[key]}
						{counts[key] ? (
							<span className="ml-1 tabular-nums text-muted-foreground">
								{counts[key]}
							</span>
						) : null}
					</Link>
				))}
			</nav>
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
			{tab === "homes" && <Homes data={data} />}
			{tab === "changes" && (
				<Changes data={data} refresh={() => query.refetch()} />
			)}
			{tab === "documents" && <Instruments data={data} />}
			{tab === "land" && <Land data={data} />}
			{tab === "record" && (
				<Entity key={`${data.entity?.revision ?? 0}`} data={data} />
			)}
		</section>
	);
}
