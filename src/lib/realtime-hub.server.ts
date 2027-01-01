import { createHash } from "node:crypto";
import { z } from "zod";
import {
	createRealtime,
	defineRealtimeEvents,
} from "../integrations/realtime/realtime.server";
export const realtimeEvents = defineRealtimeEvents({
	"notifications.created": z.strictObject({ notificationId: z.uuid() }),
	// Somebody opened, left or began to answer a shared conversation.
	"mail.presence": z.strictObject({ threadId: z.uuid() }),
});
// Nitro and Start use separate Vite module runners inside the same Node process.
// Share the application's process hub across those runners (also safe across production chunks).
const processState = globalThis as typeof globalThis & {
	__commonsConsoleRealtime?: ReturnType<
		typeof createRealtime<typeof realtimeEvents>
	>;
};
if (!processState.__commonsConsoleRealtime) {
	const hub = createRealtime(realtimeEvents);
	processState.__commonsConsoleRealtime = hub;
	for (const signal of ["SIGINT", "SIGTERM"] as const)
		process.once(signal, () => hub.close());
}
export const applicationRealtime = processState.__commonsConsoleRealtime;
export function recipientChannel(id: string) {
	// Stable opaque human IDs are hashed; auth tokens never become channel names.
	return `user:${createHash("sha256").update(id).digest("hex")}`;
}
