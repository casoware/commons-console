import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { createJobsBoss } from "../src/integrations/jobs/boss.server";

// A producer only. The already-running application must consume this job.
const client = createJobsBoss();
try {
	await client.start();
	const message = crypto.randomUUID();
	const id = await client.send("starter.echo", { message });
	assert.ok(id);
	const deadline = Date.now() + 20_000;
	while (true) {
		const job = await client.getJobById("starter.echo", id);
		assert.notEqual(job?.state, "failed");
		if (job?.state === "completed") {
			assert.deepEqual(job.output, { echoed: message });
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
