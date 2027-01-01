import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "#/db";
import { session } from "#/db/schema";
import { auth } from "#/lib/auth";
import { MailUnavailable, withMail } from "./mail.server";
import { attempt, forgive } from "./throttle.server";

const slow = "Too many attempts. Wait a few minutes and try again.";

export async function sendConfirmationCode(headers: Headers) {
	const current = await auth.api.getSession({ headers });
	if (!current) return { ok: false, message: "Sign in again." };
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
