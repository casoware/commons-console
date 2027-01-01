import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import { mailThreads as threads, user } from "#/db/schema";
import {
	applicationRealtime,
	recipientChannel,
} from "#/lib/realtime-hub.server";
import type { Actor } from "../access/access-sql.server";
import type { beat } from "./input";
import { check, type Database, right } from "./rights.server";

// Who has a conversation open right now. It lives in the memory of the
// application, like the realtime hub: after a restart the open screens report
// again. What a person wrote never comes here.
type Visit = { name: string; writing: boolean; at: number };
const shared = globalThis as typeof globalThis & {
	__commonsConsoleMailPresence?: Map<string, Map<string, Visit>>;
};
shared.__commonsConsoleMailPresence ??= new Map();
const rooms = shared.__commonsConsoleMailPresence;
// A screen reports every 20 seconds. One that is gone is forgotten after two.
export const forgetAfter = 50000;

function sweep(now: number) {
	for (const [id, room] of rooms) {
		for (const [person, visit] of room)
			if (now - visit.at > forgetAfter) room.delete(person);
		if (!room.size) rooms.delete(id);
	}
}

/**
 * Says that the actor is here and returns who else is. Needs the right to read
 * the conversation each time. The others get a hint that names nothing but the
 * conversation, and ask again with their own rights.
 */
export async function visit(
	database: Database,
	a: Actor,
	{ threadId, doing }: z.infer<typeof beat>,
	now = Date.now(),
) {
	sweep(now);
	const [me] = await database
		.select({ name: user.name })
		.from(threads)
		.innerJoin(user, eq(user.id, a.userId))
		.where(and(eq(threads.id, threadId), right(a, "view", threads.mailboxId)));
	if (!me) rooms.get(threadId)?.delete(a.userId);
	check(me);
	const room = rooms.get(threadId) ?? new Map<string, Visit>();
	const before = room.get(a.userId);
	if (doing === "gone") room.delete(a.userId);
	else {
		room.set(a.userId, {
			name: me.name,
			writing: doing === "writing",
			at: now,
		});
		rooms.set(threadId, room);
	}
	const others = [...room].filter(([id]) => id !== a.userId);
	if (
		doing === "gone"
			? before
			: !before || before.writing !== (doing === "writing")
	)
		for (const [id] of others)
			try {
				applicationRealtime.publish(recipientChannel(id), "mail.presence", {
					threadId,
				});
			} catch {
				// Only a hint. The next report brings the same answer.
			}
	return others.map(([, { name, writing }]) => ({ name, writing }));
}
