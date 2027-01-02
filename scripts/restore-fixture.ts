import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { symmetricEncrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db } from "../src/db";
import * as s from "../src/db/schema";
import { env } from "../src/env";
import {
	authorizeRecovery,
	completeRecovery,
} from "../src/features/account/recovery.server";
import { createDocuments } from "../src/features/documents/documents.server";
import { track } from "../src/features/operations/health.server";
import { save, status } from "../src/features/operations/status.server";
import { referenceFor } from "../src/features/references/references.server";
import { createJobsBoss } from "../src/integrations/jobs/boss.server";
import { jobRegistry } from "../src/integrations/jobs/registry";
import { auth } from "../src/lib/auth";
import { createPrivateFiles } from "../src/lib/private-files.server";

const [phase, directory] = process.argv.slice(2);
const url = new URL(env.DATABASE_URL);
if (
	env.NODE_ENV !== "test" ||
	url.hostname !== "127.0.0.1" ||
	!/^\/drill_[0-9a-f]{32}$/.test(url.pathname) ||
	!["seed", "verify"].includes(phase) ||
	!directory
)
	throw new Error("Run the isolated rehearsal script.");
const files = createPrivateFiles(["documents"], join(directory, "private"));
const digest = (value: Uint8Array | string) =>
	createHash("sha256").update(value).digest("hex");
const fixture = async () =>
	digest(
		Buffer.concat([
			await readFile(join(directory, "recovery")),
			Buffer.from(env.BETTER_AUTH_SECRET),
		]),
	);
async function user(name: string) {
	const password = randomUUID(),
		factor = randomUUID();
	const account = { userId: randomUUID(), sessionId: randomUUID() };
	const { userId } = account;
	await db
		.insert(s.user)
		.values({
			id: userId,
			name,
			email: `${name}@example.test`,
			emailVerified: true,
			twoFactorEnabled: true,
		});
	await db
		.insert(s.session)
		.values({
			id: account.sessionId,
			userId,
			token: randomUUID(),
			expiresAt: new Date(Date.now() + 600000),
			factorVerified: true,
		});
	await db
		.insert(s.account)
		.values({
			id: randomUUID(),
			userId,
			providerId: "credential",
			accountId: userId,
			password: await (await auth.$context).password.hash(password),
		});
	await db
		.insert(s.twoFactor)
		.values({
			id: randomUUID(),
			userId,
			secret: await symmetricEncrypt({
				key: env.BETTER_AUTH_SECRET,
				data: factor,
			}),
			backupCodes: randomUUID(),
			verified: true,
		});
	return { ...account, password, factor };
}
async function seed() {
	await migrate(db, { migrationsFolder: "drizzle" });
	const boss = createJobsBoss("migration");
	try {
		await boss.start();
	} finally {
		await boss.stop({ graceful: true, timeout: 10000 });
	}
	const manager = await user("custodian");
	await user("member");
	const createdBy = manager.userId,
		documentId = randomUUID(),
		versionId = randomUUID(),
		storageKey = files.createKey("documents");
	const bytes = Buffer.from(await fixture());
	await files.putObject(storageKey, bytes);
	await db
		.insert(s.documents)
		.values({ id: documentId, evidence: "recovery", currentVersion: 1, createdBy });
	await db
		.insert(s.documentVersions)
		.values({
			id: versionId,
			documentId,
			version: 1,
			createdBy,
			storageKey,
			sha256: digest(bytes),
			name: "Evidence",
			byteCount: bytes.length,
			contentType: "text/plain",
		});
	await db
		.insert(s.accessGrants)
		.values(
			["account.recover", "operations.manage"].map((action) => ({
				action,
				role: "administrator",
				userId: createdBy,
			})),
		);
	await db
		.insert(s.mailboxes)
		.values({
			title: "Private",
			address: "inbox@example.test",
			kind: "shared",
			autoSync: true,
			lastSync: new Date(0),
			syncState: "ready",
		});
	const snapshot = await status(db, manager);
	assert.equal(snapshot.log.length, 0);
	assert.equal(snapshot.payment, null);
	assert.equal(snapshot.mail.stale, 1);
	assert.equal(snapshot.smtp, "Not configured");
	await save(db, manager, {
		action: "assign",
		area: "Backups and private files",
		userId: createdBy,
	});
	await save(db, manager, {
		action: "record",
		kind: "backup",
		verified: true,
		at: new Date(Date.now() - 60000).toISOString(),
		manifest: digest(bytes),
		nextDue: "2020-01-01",
	});
	await assert.rejects(
		track(db, "calendar.remind", async () => {
			throw new Error("Expected interruption");
		}),
	);
	await track(db, "calendar.remind", async () => true);
	// What a restored installation has to bring along: balanced books, the limit
	// on mail and a job that is still due.
	await db.transaction(async (tx) => {
		const [fund] = await tx
			.insert(s.funds)
			.values({ code: "OP", name: "Operating", kind: "operating" })
			.returning();
		const accounts = await tx
			.insert(s.ledgerAccounts)
			.values([
				{ code: "1000", name: "Checking", kind: "asset" },
				{ code: "4000", name: "Assessments", kind: "income" },
			])
			.returning();
		const [period] = await tx
			.insert(s.fiscalPeriods)
			.values({
				startsOn: "2026-01-01",
				endsOn: "2026-12-31",
				yearEnd: "2026-12-31",
			})
			.returning();
		const [entry] = await tx
			.insert(s.journalEntries)
			.values({
				sourceType: "rehearsal",
				sourceId: documentId,
				lineCount: 2,
				fingerprint: digest(documentId),
				kind: "manual",
				currency: "USD",
				periodId: period.id,
				accountingDate: "2026-03-01",
				reference: "Rehearsal",
				actorId: createdBy,
			})
			.returning();
		await tx.insert(s.journalLines).values(
			accounts.map((account, index) => ({
				entryId: entry.id,
				position: index + 1,
				fundId: fund.id,
				fundCode: fund.code,
				fundName: fund.name,
				accountId: account.id,
				accountCode: account.code,
				accountName: account.name,
				side: index ? ("credit" as const) : ("debit" as const),
				cents: 125_050,
			})),
		);
		const limit = {
			limited: true,
			addresses: ["custodian@example.test"],
			revision: 3,
			changedBy: createdBy,
		};
		await tx
			.insert(s.mailRestriction)
			.values(limit)
			.onConflictDoUpdate({
				target: s.mailRestriction.singleton,
				set: limit,
			});
	});
	const queue = createJobsBoss("admin");
	try {
		await queue.start();
		await queue.createQueue("documents.expiry");
		assert.ok(
			await queue.send(
				"documents.expiry",
				{},
				jobRegistry["documents.expiry"].queue,
			),
		);
	} finally {
		await queue.stop({ graceful: true, timeout: 10000 });
	}
	// For the sign-in through the proxy. This stays out of the backup.
	await writeFile(
		join(directory, "sign-in.json"),
		JSON.stringify({
			email: "custodian@example.test",
			password: manager.password,
			factor: manager.factor,
			file: await referenceFor(db, versionId),
			sha256: digest(bytes),
		}),
	);
}
async function verify() {
	const boss = createJobsBoss("admin");
	try {
		await boss.start();
		assert.ok((await boss.detectSchemaDrift()).ok);
	} finally {
		await boss.stop({ graceful: true, timeout: 10000 });
	}
	const users = await db
		.select({ name: s.user.name, userId: s.user.id, sessionId: s.session.id })
		.from(s.user)
		.innerJoin(s.session, eq(s.session.userId, s.user.id));
	const [limit] = await db.select().from(s.mailRestriction);
	assert.ok(limit.limited && limit.revision === 3);
	const lines = await db.select().from(s.journalLines);
	assert.ok(lines.length === 2 && lines[0].cents === lines[1].cents);
	const custodian = users.find((row) => row.name === "custodian"),
		member = users.find((row) => row.name === "member");
	assert.ok(users.length === 2 && custodian && member);
	const snapshot = await status(db, custodian);
	assert.equal(snapshot.custodians[0].name, "custodian");
	assert.equal(snapshot.assignments[0].name, "custodian");
	assert.ok(
		snapshot.log[0].nextDue && snapshot.log[0].nextDue < snapshot.today,
	);
	const run = snapshot.jobs.find(
		(row) => row.name === "calendar.remind",
	)?.health;
	assert.ok(run?.failedAt && run.succeededAt && run.failures === 1);
	await assert.rejects(status(db, member));
	await assert.rejects(
		save(db, member, {
			action: "assign",
			area: "Backups and private files",
			userId: member.userId,
		}),
	);
	const rows = await db.select().from(s.documentVersions);
	assert.equal(rows.length, 1);
	const [evidence] = rows;
	const library = createDocuments(db, files);
	const reference = await referenceFor(db, evidence.id);
	const request = () =>
		new Request(
			`https://restore.example.test/api/documents?ref=${reference}`,
		);
	assert.equal((await library.handle(member, request())).status, 404);
	const file = await library.handle(custodian, request());
	assert.ok(file.ok);
	const bytes = await file.text();
	assert.ok(digest(bytes) === evidence.sha256 && bytes === (await fixture()));
	let token = "";
	await authorizeRecovery(
		custodian,
		{ targetId: member.userId, evidenceId: evidence.id, approved: true },
		db,
		async (_, value) => {
			token = value;
		},
	);
	const password = randomUUID();
	await completeRecovery(token, password, db);
	const [account] = await db
		.select()
		.from(s.account)
		.where(eq(s.account.userId, member.userId));
	assert.ok(
		account.password &&
			(await (
				await auth.$context
			).password.verify({ hash: account.password, password })),
	);
	assert.equal(
		(
			await db
				.select()
				.from(s.session)
				.where(eq(s.session.userId, member.userId))
		).length,
		0,
	);
	console.log(
		"Restored both named accounts, job history, queue schema, backup report, configuration and one restricted file. Verified file hash, access denial and custodian recovery without external sends.",
	);
}
try {
	if (phase === "seed") await seed();
	else await verify();
} catch {
	console.error("Synthetic restore check failed during", phase);
	process.exitCode = 1;
} finally {
	await db.$client.end();
}
