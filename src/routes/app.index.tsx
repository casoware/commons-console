import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { PageHeader } from "#/components/section";
import { AgendaView } from "#/components/ui/event-calendar";
import { contextName } from "#/features/access/contexts";
import { DueDecisions } from "#/features/access/due";
import { ThreadSheet } from "#/features/mail/sheet";
import { dateKinds, dateLink } from "#/features/meetings/dates";
import { RecentActivity } from "#/features/overview/activity";
import { CashByFund, Collected } from "#/features/overview/charts";
import { Figures } from "#/features/overview/figures";
import { HomeOverview } from "#/features/overview/home";
import { Notices } from "#/features/overview/notices";
import { overview } from "#/features/overview/overview.functions";
import { Part } from "#/features/overview/parts";
import { WaitingWork } from "#/features/overview/waiting";
import { MailWork, Tasks } from "#/features/overview/work";

export const Route = createFileRoute("/app/")({
	loader: () => overview(),
	gcTime: 0,
	preload: false,
	component: Overview,
});
function Overview() {
	const { user, access } = Route.useRouteContext();
	const data = Route.useLoaderData();
	const router = useRouter();
	const [thread, open] = useState<string>();
	const own = contextName("administrator", access.administration);
	const titles = access.choices.map((office) => office.title).join(" · ");
	if (data.kind === "home")
		return (
			<div className="max-w-3xl space-y-7">
				<PageHeader title="Overview" />
				<HomeOverview data={data.home} scope={user.id} />
				<Notices rows={data.notices} />
			</div>
		);
	const { due, work, mine, books, dates } = data;
	const may = (right: string) => access.actions.includes(right);
	const reads = may("mailbox.view");
	const scope = `${user.id} ${access.officeId}`;
	const named = [...mine.tasks, ...mine.forms];
	return (
		<div className="@container space-y-6">
			<PageHeader title="Overview" detail={access.officeId ? titles : own} />
			<Figures
				books={books}
				mine={
					named.length +
					mine.bills.length +
					mine.closings.length +
					work.requests
				}
				late={named.filter((item) => item.late).length}
				unread={reads ? data.unreadMails : undefined}
			/>
			<DueDecisions due={due} own={own} />
			<div className="grid gap-x-10 gap-y-7 @4xl:grid-cols-[minmax(0,5fr)_minmax(0,3fr)]">
				<div className="min-w-0 space-y-7">
					<Tasks work={mine} requests={work.requests} scope={scope} />
					{books && <CashByFund books={books} scope={scope} />}
					{reads && <MailWork mail={mine.mail} open={open} />}
				</div>
				<div className="min-w-0 space-y-7">
					<Part
						title="Coming up"
						all={
							<Link to="/app/meetings" search={{ view: "calendar" }}>
								Calendar
							</Link>
						}
					>
						<AgendaView
							events={dates.rows.slice(0, 8)}
							kinds={dateKinds}
							link={dateLink}
							today={dates.today}
							empty="Nothing in the next 60 days."
						/>
					</Part>
					{books && <Collected books={books} />}
					<WaitingWork work={work} own={access.officeId ? own : undefined} />
					<Notices rows={data.notices} thread={reads ? open : undefined} />
					<RecentActivity rows={data.activity} />
				</div>
			</div>
			{thread && (
				<ThreadSheet
					key={thread}
					threadId={thread}
					scope={`${user.id} ${access.officeId}`}
					me={user.id}
					actions={access.actions}
					open={open}
					close={() => {
						open(undefined);
						void router.invalidate();
					}}
				/>
			)}
		</div>
	);
}
