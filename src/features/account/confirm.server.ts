import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "#/db";
import { session, user } from "#/db/schema";
import { auth } from "#/lib/auth";
import { elevated } from "../access/access-sql.server";
import { MailUnavailable, withMail } from "./mail.server";
import { attempt, forgive } from "./throttle.server";

const slow = "Too many attempts. Wait a few minutes and try again.";
const noCode = "Use your authenticator or a recovery code.";

/**
 * An emailed code confirms a resident, and somebody who still has to set up an
 * authenticator. Whoever needs a second factor and has one uses that, because
 * the mailbox must never stand in for it.
 */
export async function confirmsByMail(userId: string) {
	const [row] = await db
		.select({
			ok: sql<boolean>`not (${user.twoFactorEnabled} and ${elevated(userId)})`,
		})
		.from(user)
		.where(eq(user.id, userId));
	return !!row?.ok;
}

export async function sendConfirmationCode(headers: Headers) {
	const current = await auth.api.getSession({ headers });
	if (!current) return { ok: false, message: "Sign in again." };
	if (!(await confirmsByMail(current.user.id)))
		return { ok: false, message: noCode };
	if (!(await attempt("confirm", current.user.id)))
		return { ok: false, message: slow };
	try {
		await withMail(() =>
			auth.api.sendVerificationOTP({
				body: { email: current.user.email, type: "email-verification" },
			}),
		);
	} catch (error) {
		if (!(error instanceof MailUnavailable)) throw error;
		return { ok: false, message: error.message };
	}
	return { ok: true };
}
export async function acceptConfirmationCode(headers: Headers, code: string) {
	const current = await auth.api.getSession({ headers });
	if (!current) return { ok: false, message: "Sign in again." };
	if (!(await confirmsByMail(current.user.id)))
		return { ok: false, message: noCode };
	if (!(await attempt("factor", current.user.id)))
		return { ok: false, message: slow };
	try {
		// Consumes the code. The account's address is already verified.
		await auth.api.verifyEmailOTP({
			body: { email: current.user.email, otp: code },
		});
	} catch {
		return {
			ok: false,
			message: "Check the code and try again, or send a new one.",
		};
	}
	await db
		.update(session)
		.set({ verifiedAt: new Date() })
		.where(
			and(
				eq(session.id, current.session.id),
				gt(session.expiresAt, sql`statement_timestamp()`),
			),
		);
	await forgive("factor", current.user.id);
	return { ok: true };
}
