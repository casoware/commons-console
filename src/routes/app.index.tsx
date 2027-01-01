import { IconChevronRight } from "@tabler/icons-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { DueDecisions } from "#/features/access/due";
import { navigationFor } from "#/features/navigation";
import { overview } from "#/features/overview/overview.functions";
import { WaitingWork } from "#/features/overview/waiting";

export const Route = createFileRoute("/app/")({
	loader: () => overview(),
	gcTime: 0,
	preload: false,
	component: Overview,
});
function Overview() {
	const { access, administration } = Route.useRouteContext();
	const { due, work } = Route.useLoaderData();
	const groups = navigationFor(access, administration);
	// Somebody with work here starts with what waits. Their menu names the
	// screens. A resident has a few screens and sees those too.
	const open = ["/app/meetings", "/app/voting", "/app/forms"];
	const works = groups.some(
		(group) =>
			group.title === "Association" &&
			group.items.some((item) => !open.includes(item.to)),
	);
	const offices = access.choices.filter(
		(o) => access.every || o.id === access.officeId,
	);
	return (
		<div className="space-y-7">
			<header>
				<p className="mb-1 text-sm font-medium text-muted-foreground">
					{access.officeId
						? offices.map((o) => o.title).join(" · ") || "Office access ended"
						: "Personal account"}
				</p>
				<h1 className="text-3xl font-semibold tracking-tight">Overview</h1>
			</header>
			<DueDecisions due={due} />
			<WaitingWork
				work={work}
				office={!!access.officeId}
				treasurer={access.actions.includes("accounting.view")}
				works={works}
			/>
			{(works ? [] : groups).map((group) => (
				<section key={group.title}>
					<h2 className="mb-2 text-sm font-semibold">{group.title}</h2>
					<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
						{group.items.map(({ to, label, icon: Icon }) => (
							<Link
								to={to}
								key={to}
								className="flex items-center gap-3 rounded-xl border bg-card px-4 py-4 text-sm font-medium hover:bg-accent"
							>
								<span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-accent-foreground">
									<Icon size={20} aria-hidden />
								</span>
								{label}
								<IconChevronRight
									className="ml-auto shrink-0 text-primary"
									size={17}
									aria-hidden
								/>
							</Link>
						))}
					</div>
				</section>
			))}
		</div>
	);
}
