import { db } from "#/db";
import { requireActor } from "../access/access.server";
import { signals } from "./dashboard.server";

export async function voteEvents(request: Request) {
	const headers = {
		"Cache-Control": "private, no-store",
		"Content-Type": "text/event-stream",
		"X-Accel-Buffering": "no",
	};
	if (new URL(request.url).search)
		return new Response(null, { status: 400, headers });
	const actor = await requireActor(request.headers).catch(() => null);
	if (!actor) return new Response(null, { status: 401, headers });
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopped = false;
	const stop = () => {
		stopped = true;
		clearTimeout(timer);
	};
	request.signal.addEventListener("abort", stop, { once: true });
	const stream = new ReadableStream(
		{
			start(controller) {
				let last: string | undefined;
				const poll = async () => {
					if (stopped) return;
					try {
						const rows = await signals(db, actor);
						if (stopped) return;
						const current = JSON.stringify(rows);
						const change = last !== undefined && last !== current;
						controller.enqueue(
							new TextEncoder().encode(
								change ? "data: refresh\n\n" : ": connected\n\n",
							),
						);
						last = current;
						if (
							controller.desiredSize === null ||
							controller.desiredSize <= 0 ||
							!rows.length
						) {
							stop();
							controller.close();
							return;
						}
						timer = setTimeout(poll, 5000);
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
		},
		new ByteLengthQueuingStrategy({ highWaterMark: 262144 }),
	);
	return new Response(stream, { headers });
}
