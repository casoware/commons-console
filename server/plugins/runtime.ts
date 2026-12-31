import { definePlugin } from "nitro";

// Run once per Node process, before Nitro creates its listener. Development
// continues to use the explicit migration and worker commands.
const runtime =
	import.meta.dev || import.meta.prerender
		? undefined
		: await import("../runtime")
				.then(({ startRuntime }) => startRuntime())
				.catch(() => {
					// Driver errors can carry the connection string or private row values.
					console.error("Application startup failed");
					process.exit(1);
				});

export default definePlugin(({ hooks }) => {
	if (!runtime) return;
	hooks.hook("shutdown", ({ waitUntil }) => waitUntil(runtime.drain()));
	hooks.hook("close", runtime.close);
});
