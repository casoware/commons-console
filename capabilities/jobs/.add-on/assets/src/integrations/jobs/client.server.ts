import { sql } from "drizzle-orm";
import { fromDrizzle, type PgBoss } from "pg-boss";
import type { db } from "#/db";
import { assertTransactionalJobsDatabase, createJobsBoss } from "./boss.server";
import { type JobName, type JobPayload, jobRegistry } from "./registry";

type AppTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

import { createJobsLifecycle } from "./lifecycle.server";

export async function ensureJobQueues(
	boss: PgBoss,
	queues: readonly JobName[] = Object.keys(jobRegistry) as JobName[],
) {
	await Promise.all(
		queues.map((name) => boss.createQueue(name, jobRegistry[name].queue)),
	);
}
// A production server can load this module through separate application
// and server bundles. The shutdown hook must own the same producer used by
// request handlers, including the timers created by the first enqueue.
const createProducer = () =>
	createJobsLifecycle(() => createJobsBoss("producer"), ensureJobQueues);
const state = globalThis as typeof globalThis & {
	__commonsConsoleProducer?: ReturnType<typeof createProducer>;
};
const lifecycle = state.__commonsConsoleProducer ?? createProducer();
if (process.env.NODE_ENV === "production")
	state.__commonsConsoleProducer = lifecycle;
export const getJobsClient = lifecycle.get;
export const stopJobsClient = lifecycle.stop;

export async function sendJob<TName extends JobName>(
	name: TName,
	payload: JobPayload<TName>,
) {
	const parsed = jobRegistry[name].payload.parse(payload);
	const boss = await getJobsClient();
	const id = await boss.send(name, parsed, jobRegistry[name].queue);
	if (!id) throw new Error(`pg-boss did not create ${name}`);
	return id;
}

export async function sendJobInTransaction<TName extends JobName>(
	tx: AppTransaction,
	name: TName,
	payload: JobPayload<TName>,
) {
	assertTransactionalJobsDatabase();
	const parsed = jobRegistry[name].payload.parse(payload);
	const boss = await getJobsClient();
	const id = await boss.send(name, parsed, {
		...jobRegistry[name].queue,
		db: fromDrizzle(tx, sql),
	});
	if (!id) throw new Error(`pg-boss did not create ${name}`);
	return id;
}
