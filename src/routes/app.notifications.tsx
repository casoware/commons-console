import {
	useInfiniteQuery,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { PageHeader, Section, TabLink, Tabs } from "#/components/section";
import {
	listNotifications,
	setNotificationRead,
} from "../features/notifications/notifications.functions";
import { useNotificationHints } from "../features/notifications/use-notification-hints";
import { addressOf } from "../features/references/kinds";
import { nameOf } from "../features/references/names";
export const Route = createFileRoute("/app/notifications")({
	staticData: { section: true },
	validateSearch: z.object({
		view: z.enum(["all", "unread"]).optional().catch(undefined),
	}),
	component: NotificationsPage,
});
const linkOf = (thread: unknown) =>
	addressOf((typeof thread === "string" && nameOf(thread)) || "") ?? {
		to: "/app/inbox",
	};
function NotificationsPage() {
	useNotificationHints();
	const client = useQueryClient();
	const { view = "all" } = Route.useSearch();
	const unreadOnly = view === "unread";
	const query = useInfiniteQuery({
		queryKey: ["notifications", unreadOnly],
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) =>
			listNotifications({ data: { unreadOnly, cursor: pageParam } }),
		getNextPageParam: (page) => page.nextCursor ?? undefined,
	});
	const mutation = useMutation({
		mutationFn: ({ id, read }: { id: string; read: boolean }) =>
			setNotificationRead({ data: { id, read } }),
		onSuccess: () => client.invalidateQueries({ queryKey: ["notifications"] }),
	});
	return (
		<Section>
			<div className="space-y-6">
				<PageHeader
					title="Notifications"
					detail={
						<Link
							to="/app/security"
							search={{ view: "notices" }}
							className="underline"
						>
							Choose what you hear about
						</Link>
					}
				/>
				<Tabs label="Notifications">
					{(["all", "unread"] as const).map((key) => (
						<TabLink
							key={key}
							to="/app/notifications"
							search={{ view: key }}
							current={view === key}
						>
							{key === "all" ? "All" : "Unread"}
						</TabLink>
					))}
				</Tabs>
				{query.isPending ? (
					<p>Loading notifications…</p>
				) : query.isError ? (
					<button type="button" onClick={() => void query.refetch()}>
						Try again
					</button>
				) : (
					<>
						{query.data.pages.flatMap((page) => page.notifications).length ===
							0 && <p>No notifications yet.</p>}
						<ul className="divide-y">
							{query.data.pages
								.flatMap((page) => page.notifications)
								.map((notification) => (
									<li key={notification.id} className="py-4 first:pt-0">
										<h2 className="font-medium">{notification.title}</h2>
										{notification.type.startsWith("mail.") ? (
											<>
												{/* The link of the email, as a link. */}
												<p>{notification.body.split("\n\nOpen it: ")[0]}</p>
												<Link
													{...linkOf(notification.metadata.threadId)}
													className="mt-3 mr-4 inline-block underline"
												>
													Open
												</Link>
											</>
										) : notification.type === "account.managed" ? (
											<>
												<p>{notification.body.split("\n\nOpen it: ")[0]}</p>
												<Link
													to="/app/security"
													search={{ view: "history" }}
													className="mt-3 mr-4 inline-block underline"
												>
													See what changed
												</Link>
											</>
										) : (
											<p className="whitespace-pre-wrap">{notification.body}</p>
										)}
										<button
											type="button"
											className="mt-3 underline"
											disabled={mutation.isPending}
											onClick={() =>
												mutation.mutate({
													id: notification.id,
													read: notification.readAt === null,
												})
											}
										>
											{notification.readAt ? "Mark unread" : "Mark read"}
										</button>
									</li>
								))}
						</ul>
						{query.hasNextPage && (
							<button
								type="button"
								disabled={query.isFetchingNextPage}
								onClick={() => void query.fetchNextPage()}
							>
								Load more
							</button>
						)}
					</>
				)}
				{mutation.isError && (
					<p role="alert">
						Could not update the notification. Please try again.
					</p>
				)}
			</div>
		</Section>
	);
}
