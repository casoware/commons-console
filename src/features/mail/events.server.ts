import { sql } from "drizzle-orm";
import { db } from "#/db";
import { mailboxes, mailThreads } from "#/db/schema";
import {
	applicationRealtime,
	recipientChannel,
} from "#/lib/realtime-hub.server";
import { requireActor } from "../access/access.server";
import { right } from "./rights.server";

export async function mailEvents(request: Request) {
	const headers = {
		"Cache-Control": "private, no-store",
		"Content-Type": "text/event-stream",
		"X-Accel-Buffering": "no",
	};
	const actor = await requireActor(request.headers).catch(() => null);
	if (!actor) return new Response(null, { status: 401, headers });
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopped = false;
	let unsubscribe = () => {};
	const stop = () => {
		stopped = true;
		unsubscribe();
		clearTimeout(timer);
	};
	request.signal.addEventListener("abort", stop, { once: true });
	const stream = new ReadableStream({
		start(controller) {
			let last: string | undefined;
			// Passed on as it comes. It names a conversation this person had open.
			unsubscribe = applicationRealtime.subscribe(
				[recipientChannel(actor.userId)],
				(event) => {
					if (event.type !== "mail.presence" || stopped) return;
					try {
						controller.enqueue(
							new TextEncoder().encode(
								`event: presence\ndata: ${event.body}\n\n`,
							),
						);
					} catch {
						stop();
					}
				},
			);
			const poll = async () => {
				if (stopped) return;
				try {
					const rows = await db
						.select({
							id: mailboxes.id,
							version: sql<string>`(select coalesce(sum(t.version),0)::text from ${mailThreads} t where t.mailbox_id="mailbox"."id")`,
						})
						.from(mailboxes)
						.where(right(actor, "view", mailboxes.id))
						.orderBy(mailboxes.id);
					if (stopped) return;
					const current = JSON.stringify(rows);
					const change = last !== undefined && last !== current;
					controller.enqueue(
						new TextEncoder().encode(
							change ? "data: refresh\n\n" : ": connected\n\n",
						),
					);
					last = current;
					if (!rows.length) {
						stop();
						controller.close();
						return;
					}
					timer = setTimeout(poll, 10000);
				} catch {
					if (!stopped) {
						stop();
						controller.close();
					}
				}
			};
			void poll();
		},
		cancel: stop,
	});
	return new Response(stream, { headers });
}
