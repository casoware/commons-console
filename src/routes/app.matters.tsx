import { useQuery } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	useLocation,
	useNavigate,
} from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { input } from "#/features/accounting/style";
import { type Kind, kinds } from "#/features/matters/input";
import { loadMatter, loadMatters } from "#/features/matters/matters.functions";
import { MatterPage, NewMatter, Rows } from "#/features/matters/view";
import { card } from "#/features/ownership/view";

export const Route = createFileRoute("/app/matters")({
	validateSearch: z.object({ matter: z.uuid().optional() }),
	gcTime: 0,
	preload: false,
	component: MattersPage,
});
function MattersPage() {
	const { user, access } = Route.useRouteContext();
	const record = useLocation({ select: (at) => at.state.record });
	const { matter = record } = Route.useSearch();
	const navigate = useNavigate();
	const scope = user.id + access.officeId;
	const [status, setStatus] = useState<"active" | "closed">("active");
	const [kind, setKind] = useState<Kind | "">("");
	const [search, setSearch] = useState("");
	const list = useQuery({
		queryKey: ["matters", scope, "list", status, kind, search],
		queryFn: () =>
			loadMatters({ data: { status, kind: kind || undefined, search } }),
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
	if (list.isError) return <p role="alert">Your office has no matters.</p>;
	if (!list.data) return <p role="status">Loading matters…</p>;
	const { rows, rights, offices } = list.data;
	if (matter)
		return (
			<section className="grid min-w-0 gap-4 text-sm">
				<Link to="/app/matters" className="justify-self-start underline">
					All matters
				</Link>
				{one.isError && <p role="alert">You cannot open this matter.</p>}
				{!one.data && !one.isError && <p role="status">Loading the matter…</p>}
				{one.data && !one.isError && (
					<MatterPage key={matter} matter={one.data} offices={offices} />
				)}
			</section>
		);
	return (
		<section className="grid min-w-0 gap-4 text-sm">
			<h1 className="text-2xl font-semibold">Matters</h1>
			{rights.manage && (
				<details className={card}>
					<summary className="cursor-pointer font-semibold">
						Open a matter
					</summary>
					<div className="mt-3">
						<NewMatter
							offices={offices}
							done={(id) =>
								void navigate({ to: "/app/matters", search: { matter: id } })
							}
						/>
					</div>
				</details>
			)}
			<div className="grid min-w-0 gap-3 sm:grid-cols-3">
				<label>
					Search
					<input
						type="search"
						className={input}
						value={search}
						maxLength={120}
						onChange={(e) => setSearch(e.target.value)}
					/>
				</label>
				<label>
					Kind
					<select
						className={input}
						value={kind}
						onChange={(e) => setKind(e.target.value as Kind | "")}
					>
						<option value="">All kinds</option>
						{Object.entries(kinds).map(([id, label]) => (
							<option key={id} value={id}>
								{label}
							</option>
						))}
					</select>
				</label>
				<label>
					Status
					<select
						className={input}
						value={status}
						onChange={(e) => setStatus(e.target.value as typeof status)}
					>
						<option value="active">Open and waiting</option>
						<option value="closed">Closed</option>
					</select>
				</label>
			</div>
			<Rows rows={rows} />
		</section>
	);
}
