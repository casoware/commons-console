import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { api, captured } from "./email-mailpit";

// Exercise the real Better Auth request handler against a disposable SMTP sink.
// Capture process output internally so even a regression cannot print a login token.
const stdout = process.stdout.write.bind(process.stdout),
	stderr = process.stderr.write.bind(process.stderr);
let output = "";
const capture: typeof process.stdout.write = ((
	chunk: string | Uint8Array,
	encodingOrCallback?: unknown,
	callback?: () => void,
) => {
	output += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString();
	if (typeof encodingOrCallback === "function") encodingOrCallback();
	else callback?.();
	return true;
}) as typeof process.stdout.write;
process.stdout.write = capture;
process.stderr.write = capture;
const started = new Date();
const id = randomUUID();
const address = `email-auth-${randomUUID()}@example.test`;
let link = "",
	token = "",
	failed = false;
let cleanup: (() => Promise<void>) | undefined;
try {
	assert.ok(process.env.MAILPIT_API_URL);
	const { auth, handleAuth } = await import("../src/lib/auth");
	assert.equal(
		(auth.options as import("better-auth").BetterAuthOptions).verification
			?.storeIdentifier,
		"hashed",
	);
	const { db } = await import("../src/db");
	const { mailRestriction, user, verification } = await import(
		"../src/db/schema"
	);
	const { shutdownObservability } = await import(
		"../src/integrations/observability/runtime.server"
	);
	const { closeApplicationEmail } = await import("../src/lib/email.server");
	// Account mail waits in the job queue. Deliver it from here.
	const { createJobsBoss } = await import(
		"../src/integrations/jobs/boss.server"
	);
	const { stopJobsClient } = await import(
		"../src/integrations/jobs/client.server"
	);
	const { startJobsWorker } = await import(
		"../src/integrations/jobs/worker.server"
	);
	const migration = createJobsBoss("migration");
	await migration.start();
	await migration.stop({ graceful: true });
	const worker = await startJobsWorker({ queues: ["account.email"] });
	cleanup = async () => {
		await worker.stop({ graceful: true });
		await stopJobsClient();
		await db.delete(verification).where(eq(verification.value, id));
		await db.delete(user).where(eq(user.email, address));
		await db
			.update(mailRestriction)
			.set({ addresses: sql`array_remove(${mailRestriction.addresses},${address})` });
		closeApplicationEmail();
		await shutdownObservability();
		await db.$client.end();
	};
	const base = process.env.APP_BASE_URL || "http://localhost:3000";

	// A new installation sends mail to nobody else until somebody allows it.
	await db
		.update(mailRestriction)
		.set({ addresses: sql`array_append(${mailRestriction.addresses},${address})` });
	await db.insert(user).values({ id, email: address, name: "SMTP fixture" });
	const request = await handleAuth(
		new Request(`${base}/api/auth/request-password-reset`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Origin: base },
			body: JSON.stringify({ email: address }),
		}),
	);
	assert.equal(request.status, 200);
	const mail = await captured(process.env.MAILPIT_API_URL!, (item) =>
		item.To.some((to) => to.Address === address),
	);
	assert.equal(mail.To[0]?.Address, address);
	assert.ok(mail.Text);
	assert.ok(mail.HTML);
	link = mail.Text.match(/https?:\/\/[^\s]+/)?.[0] || "";
	const parsed = new URL(link);
	assert.equal(parsed.origin, new URL(base).origin);
	token = new URLSearchParams(parsed.hash.slice(1)).get("reset") || "";
	assert.ok(token);
	assert.ok(mail.HTML.includes(link.replaceAll("&", "&amp;")));
	assert.doesNotMatch(mail.HTML, /<img|<script|<style/);
	// The persisted verification key must not be the plaintext bearer token.
	const stored = await db.select().from(verification);
	assert.ok(stored.some((row) => row.value === id));
	assert.ok(stored.every((row) => !row.identifier.includes(token)));
	const reset = () =>
		handleAuth(
			new Request(`${base}/api/auth/reset-password`, {
				method: "POST",
				headers: { Origin: base, "Content-Type": "application/json" },
				body: JSON.stringify({ token, newPassword: randomUUID() }),
			}),
		);
	const verified = await reset();
	assert.ok(verified.ok);
	assert.ok(!verified.headers.get("set-cookie")?.includes("session_token"));
	const [account] = await db.select().from(user).where(eq(user.email, address));
	assert.equal(account?.emailVerified, true);
	assert.ok(!(await reset()).ok);
	await api(process.env.MAILPIT_API_URL!, "chaos", {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ Sender: { ErrorCode: 550, Probability: 100 } }),
	});
	try {
		const failure = await handleAuth(
			new Request(`${base}/api/auth/request-password-reset`, {
				method: "POST",
				headers: { "Content-Type": "application/json", Origin: base },
				body: JSON.stringify({ email: address }),
			}),
		);
		assert.equal(failure.status, 200);
		const body = await failure.text();
		assert.ok(!body.includes("Email delivery unavailable"));
		assert.doesNotMatch(body, /550|SMTP|Chaos|example\.test/);
		const failures = async () =>
			(
				await db.execute(
					sql`select 1 from pgboss.job where name='account.email' and state='failed' and created_on>=${started}`,
				)
			).rows.length;
		for (let i = 0; i < 60 && !(await failures()); i++)
			await new Promise((resolve) => setTimeout(resolve, 100));
		assert.ok(await failures(), "A refused message must not be retried");
	} finally {
		await api(process.env.MAILPIT_API_URL!, "chaos", {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: "{}",
		});
	}
	assert.ok(output.includes("Email operation completed"));
	for (const sensitive of [
		address,
		link,
		token,
		mail.MessageID,
		mail.Subject,
		process.env.EMAIL_FROM_ADDRESS!,
		process.env.SMTP_HOST!,
	])
		assert.ok(!output.includes(sensitive), "Email content leaked to telemetry");
} catch {
	failed = true;
} finally {
	try {
		await cleanup?.();
	} catch {
		failed = true;
	}
	// Check after shutdown as well, since telemetry can flush then.
	if (
		(link && output.includes(link)) ||
		(token && output.includes(token)) ||
		output.includes(address)
	)
		failed = true;
	process.stdout.write = stdout;
	process.stderr.write = stderr;
}
if (failed) {
	console.error(
		"Better Auth SMTP fixture failed; captured output suppressed to protect tokens",
	);
	process.exitCode = 1;
} else
	console.info(
		"Real Better Auth SMTP delivery, hashed token, safe telemetry and verified password setup passed",
	);
