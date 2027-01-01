import { createOTP } from "@better-auth/utils/otp";
import {
	generateRandomString,
	symmetricDecrypt,
	symmetricEncrypt,
} from "better-auth/crypto";
import { and, desc, eq, gt, ne, sql } from "drizzle-orm";
import { db } from "#/db";
import {
	account,
	twoFactor as factors,
	session,
	user,
	verification,
} from "#/db/schema";
import { PublicError } from "#/lib/public-error";
import { type Actor, elevated, signedIn } from "../access/access-sql.server";
import { recordChange } from "./record.server";
import { confirmFirst } from "./step-up";
import { hasConfirmed } from "./step-up.server";

type Database = typeof db;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
/** A refusal written for the account owner. */
export class AccountError extends PublicError {}
function check(value: unknown, message = "Could not save."): asserts value {
	if (!value) throw new AccountError(message);
}
export const social = ["google", "facebook"] as const;
export type Method = (typeof social)[number] | "credential";

export async function accountOverview(a: Actor, database: Database = db) {
	const [owner] = await database
		.select({
			email: user.email,
			authenticator: user.twoFactorEnabled,
			required: sql<boolean>`${elevated(a.userId)}`,
		})
		.from(user)
		.where(and(eq(user.id, a.userId), signedIn(a)));
	check(owner);
	const methods = await database
		.select({ provider: account.providerId })
		.from(account)
		.where(and(eq(account.userId, a.userId), signedIn(a)));
	const sessions = await database
		.select({
			id: session.id,
			device: session.userAgent,
			startedAt: session.createdAt,
			usedAt: session.updatedAt,
			current: sql<boolean>`${session.id}=${a.sessionId}`,
		})
		.from(session)
		.where(
			and(
				eq(session.userId, a.userId),
				gt(session.expiresAt, sql`statement_timestamp()`),
				signedIn(a),
			),
		)
		.orderBy(desc(session.updatedAt));
	return {
		...owner,
		password: methods.some((m) => m.provider === "credential"),
		linked: social.filter((id) => methods.some((m) => m.provider === id)),
		sessions,
	};
}

export async function endSessions(
	a: Actor,
	id: string | null,
	database: Database = db,
) {
	await database
		.delete(session)
		.where(
			and(
				eq(session.userId, a.userId),
				ne(session.id, a.sessionId),
				id ? eq(session.id, id) : undefined,
				signedIn(a),
			),
		);
}
const endOthers = (tx: Tx, a: Actor) =>
	tx
		.delete(session)
		.where(and(eq(session.userId, a.userId), ne(session.id, a.sessionId)));

// Lock the account row first. Two removals at once then see each other, and
// neither can take away the last way in.
async function change(
	a: Actor,
	database: Database,
	work: (
		tx: Tx,
		owner: { elevated: boolean; authenticator: boolean },
	) => Promise<Parameters<typeof recordChange>[2]>,
) {
	const tell = await database.transaction(async (tx) => {
		const [owner] = await tx
			.select({ authenticator: user.twoFactorEnabled })
			.from(user)
			.where(and(eq(user.id, a.userId), signedIn(a)))
			.for("update");
		check(owner);
		check(await hasConfirmed(tx, a), confirmFirst);
		const [role] = await tx
			.select({ elevated: sql<boolean>`${elevated(a.userId)}` })
			.from(sql`(values(1)) as scope`);
		return recordChange(tx, a.userId, await work(tx, { ...owner, ...role }));
	});
	await tell(database);
}

/** Set a first password or replace the current one. Signs out other devices. */
export async function savePassword(
	a: Actor,
	password: string,
	database: Database = db,
) {
	const { auth } = await import("#/lib/auth");
	const { password: policy } = await auth.$context;
	check(
		password.length >= policy.config.minPasswordLength &&
			password.length <= policy.config.maxPasswordLength,
		"Use 12 to 128 characters.",
	);
	const encoded = await policy.hash(password);
	await change(a, database, async (tx) => {
		const [saved] = await tx
			.update(account)
			.set({ password: encoded, updatedAt: new Date() })
			.where(
				and(eq(account.userId, a.userId), eq(account.providerId, "credential")),
			)
			.returning({ id: account.id });
		if (!saved)
			await tx.insert(account).values({
				id: generateRandomString(32),
				userId: a.userId,
				accountId: a.userId,
				providerId: "credential",
				password: encoded,
			});
		await tx
			.update(user)
			.set({ passwordByMail: false })
			.where(eq(user.id, a.userId));
		await tx.delete(verification).where(eq(verification.value, a.userId));
		await endOthers(tx, a);
		return "password";
	});
}

/**
 * Remove a password or a linked account. An emailed link or code always works
 * for a resident. An account with more authority keeps a password or a linked
 * account beside its authenticator.
 */
export async function removeMethod(
	a: Actor,
	method: Method,
	database: Database = db,
) {
	const { availableProviders } = await import("#/lib/auth");
	const usable = (provider: string) =>
		["credential", ...availableProviders].includes(provider);
	await change(a, database, async (tx, owner) => {
		const held = await tx
			.select({ id: account.id, provider: account.providerId })
			.from(account)
			.where(eq(account.userId, a.userId));
		const removed = held.filter((row) => row.provider === method);
		check(removed.length, "That sign-in method is not in use.");
		check(
			!owner.elevated ||
				held.some((row) => row.provider !== method && usable(row.provider)),
			"Your office needs a password or a linked account. Add another one first.",
		);
		await tx
			.delete(account)
			.where(and(eq(account.userId, a.userId), eq(account.providerId, method)));
		await endOthers(tx, a);
		return method === "credential" ? "password removed" : "social removed";
	});
}

export async function removeAuthenticator(a: Actor, database: Database = db) {
	await change(a, database, async (tx, owner) => {
		check(
			!owner.elevated,
			"Your office needs an authenticator. You can replace it instead.",
		);
		check(owner.authenticator, "No authenticator is set up.");
		await tx.delete(factors).where(eq(factors.userId, a.userId));
		await tx
			.update(user)
			.set({ twoFactorEnabled: false, updatedAt: new Date() })
			.where(eq(user.id, a.userId));
		await tx
			.update(session)
			.set({ factorVerified: false })
			.where(eq(session.userId, a.userId));
		return "authenticator removed";
	});
}

// The new key waits beside the old one until a code proves that it was added.
// Abandoning the change therefore leaves the old authenticator working.
const replacement = (a: Actor) => `authenticator:${a.sessionId}`;
export type Proof =
	| { kind: "authenticator" | "recovery"; code: string }
	| { kind: "email"; password?: string };

export async function startReplacement(
	a: Actor,
	proof: Proof,
	headers: Headers,
	database: Database = db,
) {
	const { auth } = await import("#/lib/auth");
	const context = await auth.$context;
	const [owner] = await database
		.select({
			email: user.email,
			elevated: sql<boolean>`${elevated(a.userId)}`,
		})
		.from(user)
		.where(
			and(eq(user.id, a.userId), eq(user.twoFactorEnabled, true), signedIn(a)),
		);
	check(owner, "No authenticator is set up.");
	const { attempt } = await import("./throttle.server");
	check(
		await attempt("factor", a.userId, database),
		"Too many attempts. Wait a few minutes and try again.",
	);
	if (proof.kind === "email") {
		check(await hasConfirmed(database, a), confirmFirst);
		const [credential] = await database
			.select({ password: account.password })
			.from(account)
			.where(
				and(eq(account.userId, a.userId), eq(account.providerId, "credential")),
			);
		if (credential?.password)
			check(
				proof.password &&
					proof.password.length <= context.password.config.maxPasswordLength &&
					(await context.password.verify({
						hash: credential.password,
						password: proof.password,
					})),
				"Check your password and try again.",
			);
		// Without a password, the mailbox would be the only proof.
		else
			check(
				!owner.elevated,
				"Use your current authenticator or a recovery code.",
			);
	} else {
		const body = { code: proof.code };
		const accepted = await (proof.kind === "recovery"
			? auth.api.verifyBackupCode({ body, headers })
			: auth.api.verifyTOTP({ body, headers })
		).then(
			() => true,
			() => false,
		);
		check(accepted, "Check the code and try again.");
	}
	const secret = generateRandomString(32);
	await context.internalAdapter.deleteVerificationByIdentifier(replacement(a));
	const stored = await context.internalAdapter.createVerificationValue({
		identifier: replacement(a),
		value: await symmetricEncrypt({
			key: context.secretConfig,
			data: secret,
		}),
		expiresAt: new Date(Date.now() + 15 * 60_000),
	});
	check(stored);
	return createOTP(secret).url(context.appName, owner.email);
}

export async function finishReplacement(
	a: Actor,
	code: string,
	database: Database = db,
) {
	const { auth } = await import("#/lib/auth");
	const context = await auth.$context;
	const { attempt, forgive } = await import("./throttle.server");
	check(
		await attempt("factor", a.userId, database),
		"Too many attempts. Wait a few minutes and try again.",
	);
	const pending = await context.internalAdapter.findVerificationValue(
		replacement(a),
	);
	check(
		pending && pending.expiresAt > new Date(),
		"This setup has expired. Start again.",
	);
	const secret = await symmetricDecrypt({
		key: context.secretConfig,
		data: pending.value,
	});
	check(
		await createOTP(secret).verify(code),
		"Check the code in the new entry and try again.",
	);
	const codes = Array.from({ length: 10 }, () => {
		const text = generateRandomString(10, "a-z", "0-9", "A-Z");
		return `${text.slice(0, 5)}-${text.slice(5)}`;
	});
	const values = {
		secret: pending.value,
		backupCodes: await symmetricEncrypt({
			key: context.secretConfig,
			data: JSON.stringify(codes),
		}),
		failedVerificationCount: 0,
		lockedUntil: null,
	};
	check(await hasConfirmed(database, a), confirmFirst);
	check(
		await context.internalAdapter.consumeVerificationValue(replacement(a)),
		"This setup has expired. Start again.",
	);
	await change(a, database, async (tx, owner) => {
		check(owner.authenticator, "No authenticator is set up.");
		const [saved] = await tx
			.update(factors)
			.set(values)
			.where(and(eq(factors.userId, a.userId), eq(factors.verified, true)))
			.returning({ id: factors.id });
		check(saved);
		await endOthers(tx, a);
		return "authenticator";
	});
	await forgive("factor", a.userId, database);
	return codes;
}
