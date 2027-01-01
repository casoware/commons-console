import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { PageHeader } from "#/components/section";
import { contextName } from "#/features/access/contexts";
import { DueDecisions } from "#/features/access/due";
import { ThreadSheet } from "#/features/mail/sheet";
import { HomeOverview } from "#/features/overview/home";
import { Notices } from "#/features/overview/notices";
import { overview } from "#/features/overview/overview.functions";
import { NextMeeting, WaitingWork } from "#/features/overview/waiting";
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
	const { due, work, mine } = data;
	const may = (right: string) => access.actions.includes(right);
	const reads = may("mailbox.view");
	return (
		<div className="@container space-y-7">
			<PageHeader title="Overview" detail={access.officeId ? titles : own} />
			<DueDecisions due={due} own={own} />
			<div className="grid gap-x-10 gap-y-7 @4xl:grid-cols-[minmax(0,5fr)_minmax(0,3fr)]">
				<div className="min-w-0 space-y-7">
					{reads && <MailWork mail={mine.mail} open={open} />}
					<Tasks
						work={mine}
						requests={work.requests}
						scope={`${user.id} ${access.officeId}`}
					/>
				</div>
				<div className="min-w-0 space-y-7">
					<Notices rows={data.notices} thread={reads ? open : undefined} />
					<NextMeeting meeting={work.meeting} />
					<WaitingWork
						work={work}
						own={access.officeId ? own : undefined}
						treasurer={may("accounting.view")}
					/>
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
