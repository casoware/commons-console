import { track } from "../src/features/operations/health.server";
import {applicationQueues,scheduleApplicationJobs} from "../src/integrations/jobs/registry";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db } from "../src/db";
import { adoptBaseline } from "../src/db/adopt-baseline.server";
import { currentYears } from "../src/features/accounting/fiscal.server";
import {
	assertTransactionalJobsDatabase,
	createJobsBoss,
} from "../src/integrations/jobs/boss.server";
import { stopJobsClient } from "../src/integrations/jobs/client.server";
import { startJobsWorker } from "../src/integrations/jobs/worker.server";
import { observeJob } from "../src/integrations/observability/http.server";
import {
	initObservability,
	shutdownObservability,
} from "../src/integrations/observability/runtime.server";

async function migrateSchemas() {
	assertTransactionalJobsDatabase();
	const client = await db.$client.connect();
	try {
		// Pin the session across Drizzle's internal transaction and pg-boss's
		// separate connection. Closing it also releases the lock on failure.
		await client.query(
			"SELECT pg_advisory_lock(hashtextextended('commons-console:startup', 0))",
		);
		await adoptBaseline(client);
		console.info("Applying database migrations");
		await migrate(drizzle(client), { migrationsFolder: "drizzle" }).catch(
			(error) => {
				// A migration that refuses says why in fixed words, and the operator has
				// to read them. No other database error is logged: it can hold values.
				const { code, message } = error.cause ?? error;
				if (code === "P0001") console.error(`Upgrade refused. ${message}`);
				throw error;
			},
		);
		console.info("Applying and checking queue migrations");
		const boss = createJobsBoss("migration");
		try {
			await boss.start();
			if (!(await boss.detectSchemaDrift()).ok) {
				console.error("Queue schema drift detected");
				throw new Error("Queue schema drift detected");
			}
		} finally {
			await boss.stop({ graceful: true, timeout: 10_000 });
		}
	} finally {
		client.release(true);
	}
}

export async function startRuntime() {
	await migrateSchemas();
	await db.transaction(currentYears);
	initObservability({ registerSignals: false });
	const worker = await startJobsWorker({
		execute: (job, handler) => track(db, job.name, () => observeJob(job, handler)),
		queues: applicationQueues,
	});
	await scheduleApplicationJobs(worker);
	return {
		drain: () => worker.stop({ graceful: true, timeout: 30_000 }),
		async close() {
			try {
				await Promise.all([stopJobsClient(), db.$client.end()]);
			} finally {
				await shutdownObservability();
			}
		},
	};
}
