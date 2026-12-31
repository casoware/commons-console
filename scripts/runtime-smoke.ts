import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { createJobsBoss } from "../src/integrations/jobs/boss.server";

// A producer only. The already-running application must consume this job.
const client = createJobsBoss();
try {
	await client.start();
	// A missing notification completes locally without delivery to a provider.
 const notificationId = crypto.randomUUID();
	const id = await client.send("notifications.deliver", { notificationId, channel:"email" });
	assert.ok(id);
	const deadline = Date.now() + 20_000;
	while (true) {
		const job = await client.getJobById("notifications.deliver", id);
		assert.notEqual(job?.state, "failed");
		if (job?.state === "completed") {
			assert.deepEqual(job.output, { outcome:"permanent", category:"not-found" });
			break;
		}
		assert.ok(
			Date.now() < deadline,
			"Timed out waiting for the application worker",
		);
		await delay(200);
	}
	console.info("Application processed a queued job.");
} finally {
	await client.stop({ graceful: true, timeout: 10_000 });
}
