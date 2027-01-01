import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { db } from "#/db";
import {
	account,
	documents,
	accessGrants as grants,
	recoveries as requests,
	session,
	twoFactor,
	user,
	verification,
	documentVersions as versions,
} from "#/db/schema";
import { env } from "#/env";
import {
	type AuditWriter,
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { auth } from "#/lib/auth";
import { getApplicationEmail } from "#/lib/email.server";
import { PublicError } from "#/lib/public-error";
import { type Actor, active, can } from "../access/access-sql.server";
import { attachable } from "../documents/publications.server";
import { mailName, sentBy } from "../site/name.server";

type Database = typeof db;
const hash = (value: string) =>
	createHash("sha256").update(value).digest("hex");
const pending = and(isNull(requests.completedAt), isNull(requests.cancelledAt));
const authorized = (a: Actor) =>
	and(
		can(a, "account.recover"),
		eq(grants.userId, a.userId),
		eq(grants.action, "account.recover"),
		active(grants),
	);
const eligible = (a: Actor) =>
	and(
		can(a, "account.recover"),
		ne(user.id, a.userId),
		isNull(user.closedAt),
		eq(user.emailVerified, true),
		eq(user.twoFactorEnabled, true),
		eq(twoFactor.verified, true),
	);
const proof = (a: Actor) =>
	and(can(a, "account.recover"), attachable(a, "recovery"));
function check(value: unknown): asserts value {
	if (!value) throw new PublicError("Recovery unavailable");
}
function record(tx: AuditWriter, userId: string, id: string, event: string) {
	return appendAuditEvent(tx, {
		actor: createAuditActor("user", userId),
		subject: createAuditSubject("account_recovery", id),
		action: `account.recovery.${event}`,
	});
}

export async function recoveryOptions(a: Actor, database: Database = db) {
	if (a.officeId) return null;
	const [current] = await database
		.select({ id: grants.id })
		.from(grants)
		.where(authorized(a));
	if (!current) return null;
	const targets = await database
		.select({ id: user.id, name: user.name, email: user.email })
		.from(user)
		.innerJoin(twoFactor, eq(twoFactor.userId, user.id))
		.where(eligible(a))
		.orderBy(asc(user.name));
	const evidence = await database
		.select({ id: versions.id, name: versions.name, version: versions.version })
		.from(versions)
		.where(proof(a))
		.orderBy(desc(versions.createdAt));
	const activeRequests = await database
		.select({
			id: requests.id,
			target: user.name,
			expiresAt: requests.expiresAt,
		})
		.from(requests)
		.innerJoin(user, eq(user.id, requests.targetId))
		.where(
			and(
				can(a, "account.recover"),
				eq(requests.custodianId, a.userId),
				pending,
				gt(requests.expiresAt, sql`statement_timestamp()`),
			),
		);
	return { targets, evidence, activeRequests };
}
export async function deliver(email: string, token: string) {
	const url = new URL("/sign-in", env.APP_BASE_URL);
	url.hash = new URLSearchParams({ recover: token }).toString();
	const name = await mailName(db);
	const result = await getApplicationEmail().sendEmail(
		{
			to: [{ address: email }],
			subject: `Recover your account at ${name}`,
			text: [
				"An account custodian approved your recovery request. Use the link below within 30 minutes to replace your password and set up a new authenticator.",
				url.href,
				"If you did not request recovery, contact the association and do not use this link.",
				sentBy(name, "a custodian approved the recovery of your account"),
			].join("\n\n"),
		},
		{ kind: "account.recovery", ref: email.toLowerCase() },
	);
	check(result.outcome === "accepted");
}
export async function cancelRecovery(
	a: Actor,
	id: string,
	database: Database = db,
) {
	await database.transaction(async (tx) => {
		const [row] = await tx
			.update(requests)
			.set({ cancelledAt: new Date() })
			.where(
				and(
					can(a, "account.recover"),
					eq(requests.id, id),
					eq(requests.custodianId, a.userId),
					pending,
				),
			)
			.returning({ id: requests.id });
		check(row);
		await record(tx, a.userId, id, "cancel");
	});
}
export async function authorizeRecovery(
	a: Actor,
	input: { targetId: string; evidenceId: string; approved: boolean },
	database: Database = db,
	send = deliver,
) {
	check(!a.officeId && input.approved && a.userId !== input.targetId);
	const token = randomBytes(32).toString("base64url");
	const { id, email } = await database.transaction(async (tx) => {
		const [grant] = await tx
			.select({ id: grants.id })
			.from(grants)
			.where(authorized(a))
			.for("share");
		check(grant);
		const [recipient] = await tx
			.select({ id: user.id, email: user.email, factorId: twoFactor.id })
			.from(user)
			.innerJoin(twoFactor, eq(twoFactor.userId, user.id))
			.where(and(eligible(a), eq(user.id, input.targetId)))
			.for("update");
		check(recipient);
		const [evidence] = await tx
			.select({ id: versions.id })
			.from(versions)
			.where(and(proof(a), eq(versions.id, input.evidenceId)))
			.for("share");
		check(evidence);
		await tx
			.update(requests)
			.set({ cancelledAt: new Date() })
			.where(
				and(
					can(a, "account.recover"),
					eq(requests.targetId, recipient.id),
					pending,
				),
			);
		const [approval] = await tx
			.insert(requests)
			.values({
				targetId: recipient.id,
				custodianId: a.userId,
				grantId: grant.id,
				evidenceId: evidence.id,
				factorId: recipient.factorId,
				addressDigest: hash(recipient.email),
				tokenDigest: hash(token),
				expiresAt: sql`statement_timestamp()+interval '30 minutes'`,
			})
			.returning({ id: requests.id });
		await tx
			.delete(session)
			.where(and(can(a, "account.recover"), eq(session.userId, recipient.id)));
		await tx
			.delete(verification)
			.where(
				and(can(a, "account.recover"), eq(verification.value, recipient.id)),
			);
		await record(tx, a.userId, approval.id, "approve");
		return { id: approval.id, email: recipient.email };
	});
	try {
		await send(email, token);
	} catch {
		await database.transaction(async (tx) => {
			await tx
				.update(requests)
				.set({ cancelledAt: new Date() })
				.where(
					and(
						eq(requests.id, id),
						eq(requests.tokenDigest, hash(token)),
						pending,
					),
				);
			await record(tx, a.userId, id, "delivery_failed");
		});
		throw new Error("Recovery email unavailable");
	}
}

// Recovery grants never replace a session. Bind the one-time proof to the
// verified address, enrolled authenticator, specific evidence and dated grant.
export async function completeRecovery(
	token: string,
	password: string,
	database: Database = db,
) {
	const digest = hash(token);
	const valid = and(
		pending,
		eq(requests.tokenDigest, digest),
		gt(requests.expiresAt, sql`statement_timestamp()`),
	);
	const [known] = await database
		.select({ id: requests.id })
		.from(requests)
		.where(valid);
	check(known);
	const { password: policy } = await auth.$context;
	check(
		password.length >= policy.config.minPasswordLength &&
			password.length <= policy.config.maxPasswordLength,
	);
	const encoded = await policy.hash(password);
	await database.transaction(async (tx) => {
		const [target] = await tx
			.select({ id: user.id, email: user.email, factorId: twoFactor.id })
			.from(user)
			.innerJoin(requests, eq(requests.targetId, user.id))
			.innerJoin(twoFactor, eq(twoFactor.userId, user.id))
			.where(
				and(
					valid,
					eq(user.emailVerified, true),
					eq(user.twoFactorEnabled, true),
					eq(twoFactor.verified, true),
					eq(requests.factorId, twoFactor.id),
				),
			)
			.for("update", { of: user });
		check(target);
		const [approval] = await tx
			.select({ id: requests.id, addressDigest: requests.addressDigest })
			.from(requests)
			.innerJoin(user, eq(user.id, requests.custodianId))
			.innerJoin(grants, eq(grants.id, requests.grantId))
			.innerJoin(versions, eq(versions.id, requests.evidenceId))
			.innerJoin(documents, eq(documents.id, versions.documentId))
			.where(
				and(
					valid,
					eq(requests.targetId, target.id),
					eq(requests.factorId, target.factorId),
					eq(user.id, grants.userId),
					eq(documents.evidence, "recovery"),
					eq(user.emailVerified, true),
					eq(user.twoFactorEnabled, true),
					ne(requests.targetId, user.id),
					active(grants),
					eq(grants.action, "account.recover"),
				),
			)
			.for("update", { of: [requests, grants] });
		check(approval && approval.addressDigest === hash(target.email));
		const [used] = await tx
			.update(requests)
			.set({ completedAt: new Date() })
			.where(and(valid, eq(requests.id, approval.id)))
			.returning({ id: requests.id });
		check(used);
		const [credential] = await tx
			.update(account)
			.set({ password: encoded, updatedAt: new Date() })
			.where(
				and(
					eq(account.userId, target.id),
					eq(account.providerId, "credential"),
				),
			)
			.returning({ id: account.id });
		// Accounts that signed in with links or a social account had none.
		if (!credential)
			await tx.insert(account).values({
				id: randomUUID(),
				userId: target.id,
				accountId: target.id,
				providerId: "credential",
				password: encoded,
			});
		await tx.delete(session).where(eq(session.userId, target.id));
		await tx.delete(verification).where(eq(verification.value, target.id));
		const [removed] = await tx
			.delete(twoFactor)
			.where(
				and(
					eq(twoFactor.userId, target.id),
					eq(twoFactor.id, target.factorId),
					eq(twoFactor.verified, true),
				),
			)
			.returning({ id: twoFactor.id });
		check(removed);
		await tx
			.update(user)
			.set({
				twoFactorEnabled: false,
				passwordByMail: true,
				updatedAt: new Date(),
			})
			.where(eq(user.id, target.id));
		await record(tx, target.id, approval.id, "complete");
	});
}
