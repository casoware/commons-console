import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { Filter, PageHeader, Section, segment } from "#/components/section";
import { SplitView } from "#/components/split-view";
import { button, input } from "#/features/accounting/style";
import { Dialog } from "#/features/documents/dialog";
import { Board } from "#/features/matters/board";
import { type Kind, kinds } from "#/features/matters/input";
import { loadMatter, loadMatters } from "#/features/matters/matters.functions";
import { MatterPage, NewMatter, Rows } from "#/features/matters/view";
import { addressOf } from "#/features/references/kinds";
import { nameOf } from "#/features/references/names";
import {
	openFromMail,
	pageIn,
	useOpenRecord,
} from "#/features/references/record";

const views = ["active", "closed"] as const;
export const Route = createFileRoute("/app/matters")({
	staticData: { section: true },
	validateSearch: z.object({
		view: z.enum(views).optional().catch(undefined),
		kind: z
			.enum(Object.keys(kinds) as [Kind, ...Kind[]])
			.optional()
			.catch(undefined),
		// By status in columns, instead of the list.
		board: z.literal(true).optional().catch(undefined),
		// Messages that the application has sent name the matter like this.
		matter: z.uuid().optional().catch(undefined),
	}),
	beforeLoad: async ({ search: { matter } }) => {
		if (matter) await openFromMail("/app/matters", matter);
	},
	gcTime: 0,
	preload: false,
	component: MattersPage,
});
function MattersPage() {
	const { user, access } = Route.useRouteContext();
	const { kind, board: columns, ...asked } = Route.useSearch();
	const record = useOpenRecord();
	const matter = record?.id;
	const view = pageIn(views, asked.view, record) ?? "active";
	// A matter that is open has the list beside it.
	const board = !!columns && view === "active" && !record;
	const navigate = useNavigate();
	const scope = user.id + access.officeId;
	const [search, setSearch] = useState("");
	const [newOne, setNewOne] = useState(false);
	const list = useQuery({
		// All kinds, so that the filter can count them.
		queryKey: ["matters", scope, "list", view, board, search],
		queryFn: () =>
			loadMatters({ data: { status: board ? "board" : view, search } }),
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
			<div className="flex min-w-0 flex-wrap items-center gap-2">
				<input
					type="search"
					aria-label="Search matters"
					placeholder="Search"
					className={`${input} max-w-md min-w-0 flex-1 basis-48`}
					value={search}
					maxLength={120}
					onChange={(e) => setSearch(e.target.value)}
				/>
				<Filter
					label="Kind"
					value={kind ?? ""}
					choices={[
						{ id: "" as const, label: "All", count: all.length },
						...(Object.keys(kinds) as Kind[]).map((key) => ({
							id: key,
							label: kinds[key],
							count: all.filter((m) => m.kind === key).length,
						})),
					]}
					onChange={(key) =>
						void navigate({
							...(addressOf(record?.reference ?? "") ?? { to: "/app/matters" }),
							search: { view, kind: key || undefined, board: columns },
						})
					}
				/>
				{view === "active" && !record && (
					<nav aria-label="View of the matters" className="flex">
						{[false, true].map((one) => (
							<Link
								key={String(one)}
								to="/app/matters"
								search={{ kind, board: one || undefined }}
								activeOptions={{ exact: true }}
								className={`${segment} ${one ? "-ml-px" : ""}`}
							>
								{one ? "Board" : "List"}
							</Link>
						))}
					</nav>
				)}
			</div>
			{board && rows.length ? (
				<Board rows={rows} />
			) : (
				<Rows rows={rows} current={matter} />
			)}
		</div>
	);
	return (
		<Section
			at={view}
			counts={
				list.isPlaceholderData
					? {}
					: {
							[view]: all.filter((m) => !board || m.status !== "closed").length,
						}
			}
			countLabel="matters"
			flush={!!record}
		>
			{record ? (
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
					<PageHeader title={view === "closed" ? "Closed matters" : "Matters"}>
						{list.data?.rights.manage && (
							<button
								type="button"
								className={button}
								onClick={() => setNewOne(true)}
							>
								Open a matter
							</button>
						)}
					</PageHeader>
					{newOne && list.data && (
						<Dialog wide title="Open a matter" close={() => setNewOne(false)}>
							<NewMatter
								offices={list.data.offices}
								done={(id) => {
									setNewOne(false);
									const address = addressOf(nameOf(id) ?? "");
									if (address) void navigate(address);
								}}
							/>
						</Dialog>
					)}
					{body}
				</div>
			)}
		</Section>
	);
}
