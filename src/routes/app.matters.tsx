import { useQuery } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	useLocation,
	useNavigate,
} from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import {
	PageHeader,
	Section,
	SectionGroup,
	SectionLink,
} from "#/components/section";
import { SplitView } from "#/components/split-view";
import { input } from "#/features/accounting/style";
import { type Kind, kinds } from "#/features/matters/input";
import { loadMatter, loadMatters } from "#/features/matters/matters.functions";
import { MatterPage, NewMatter, Rows } from "#/features/matters/view";

export const Route = createFileRoute("/app/matters")({
	staticData: { section: true },
	validateSearch: z.object({
		view: z.enum(["active", "closed"]).optional().catch(undefined),
		kind: z
			.enum(Object.keys(kinds) as [Kind, ...Kind[]])
			.optional()
			.catch(undefined),
		matter: z.uuid().optional(),
	}),
	gcTime: 0,
	preload: false,
	component: MattersPage,
});
function MattersPage() {
	const { user, access } = Route.useRouteContext();
	const record = useLocation({ select: (at) => at.state.record });
	const { matter: named, view = "active", kind } = Route.useSearch();
	const matter = record ?? named;
	const navigate = useNavigate();
	const scope = user.id + access.officeId;
	const [search, setSearch] = useState("");
	const list = useQuery({
		// All kinds, so that the sidebar can count them.
		queryKey: ["matters", scope, "list", view, search],
		queryFn: () => loadMatters({ data: { status: view, search } }),
		placeholderData: (previous) => previous,
		retry: false,
		gcTime: 0,
	});
	const one = useQuery({
		queryKey: ["matters", scope, "one", matter],
		queryFn: () => loadMatter({ data: matter ?? "" }),
		enabled: !!matter,
		retry: false,
		gcTime: 0,
		// Each read is on the audit log, so it happens when somebody asks.
		refetchOnWindowFocus: false,
		refetchOnReconnect: false,
	});
	const all = list.data?.rows ?? [];
	const rows = all.filter((m) => !kind || m.kind === kind);
	const body = list.isError ? (
		<p role="alert">Your office has no matters.</p>
	) : !list.data ? (
		<p role="status">Loading matters…</p>
	) : (
		<div className="grid min-w-0 gap-3">
			<input
				type="search"
				aria-label="Search matters"
				placeholder="Search"
				className={`${input} max-w-md`}
				value={search}
				maxLength={120}
				onChange={(e) => setSearch(e.target.value)}
			/>
			<Rows rows={rows} search={{ view, kind }} current={matter} />
		</div>
	);
	return (
		<Section
			at={view}
			counts={list.isPlaceholderData ? {} : { [view]: all.length }}
			countLabel="matters"
			flush={!!matter}
			nav={
				<SectionGroup title="Kind">
					{[undefined, ...(Object.keys(kinds) as Kind[])].map((key) => (
						<SectionLink
							key={key ?? ""}
							to="/app/matters"
							search={{ view, kind: key }}
							current={kind === key}
							count={all.filter((m) => !key || m.kind === key).length}
							countLabel="matters"
						>
							{key ? kinds[key] : "All kinds"}
						</SectionLink>
					))}
				</SectionGroup>
			}
		>
			{matter ? (
				<SplitView open list={<div className="p-3 text-sm">{body}</div>}>
					<div className="grid min-w-0 gap-4 px-4 py-5 text-sm md:px-6">
						<Link
							to="/app/matters"
							search={{ view, kind }}
							className="justify-self-start underline @3xl:hidden"
						>
							All matters
						</Link>
						{one.isError && <p role="alert">You cannot open this matter.</p>}
						{!one.data && !one.isError && (
							<p role="status">Loading the matter…</p>
						)}
						{one.data && !one.isError && (
							<MatterPage
								key={matter}
								matter={one.data}
								offices={list.data?.offices ?? []}
							/>
						)}
					</div>
				</SplitView>
			) : (
				<div className="grid min-w-0 gap-4 text-sm">
					<PageHeader
						title={view === "closed" ? "Closed matters" : "Matters"}
						detail={kind && kinds[kind]}
					/>
					{list.data?.rights.manage && (
						<details>
							<summary className="cursor-pointer font-semibold">
								Open a matter
							</summary>
							<div className="mt-3">
								<NewMatter
									offices={list.data.offices}
									done={(id) =>
										void navigate({
											to: "/app/matters",
											state: { record: id },
										})
									}
								/>
							</div>
						</details>
					)}
					{body}
				</div>
			)}
		</Section>
	);
}
