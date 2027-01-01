import { eq, sql } from "drizzle-orm";
import type { db } from "#/db";
import { user } from "#/db/schema";
import {
	invitationLink,
	type NamedMail,
	type queueMail,
} from "../account/mail.server";
import { ensure, today } from "../properties/access.server";
import { sendInvitation } from "../properties/residents.server";
import { sentBy } from "../site/name.server";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Signing in with the address proves it, so the message carries no credential
// and can be sent again.
export const invitation =
	(to: { name: string; email: string }): NamedMail =>
	(name) => ({
		to: to.email,
		subject: `Your invitation to ${name}`,
		text: [
			`${to.name}, you have been invited to sign in to ${name}.`,
			`Open ${invitationLink("/sign-in", to.email)}`,
			`Sign in with this email address, ${to.email}. Choose a sign-in link or a code, and it arrives by email. You then set up an authenticator app on your phone.`,
			"If you did not expect this invitation, ignore this message.",
			sentBy(name, "an administrator invited this address"),
		].join("\n\n"),
	});

/**
 * Send somebody who never signed in the invitation they had: for a home, or for
 * an office or right. The caller checked who asks and locked the account.
 */
export async function inviteAgain(
	tx: Tx,
	to: { id: string; name: string; email: string; emailVerified: boolean },
	mail: typeof queueMail,
) {
	ensure(!to.emailVerified, "This person has already signed in.");
	const [row] = await tx
		.select({
			// An office or a right that goes beyond a home, now or later.
			staff: sql<boolean>`(exists(select 1 from access_grant g where g.user_id=${to.id} and g.role not in ('owner','resident') and g.revoked_at is null and (g.ends_at is null or g.ends_at>statement_timestamp()))
 or exists(select 1 from office_term t where t.user_id=${to.id} and t.revoked_at is null and (t.ends_at is null or t.ends_at>statement_timestamp())))`,
			homes: sql<boolean>`exists(select 1 from home_invitation i where i.user_id=${to.id})`,
			// Until when they can claim a home.
			claimUntil: sql<
				string | null
			>`(select max(i.expires_on)::text from home_invitation i where i.user_id=${to.id} and i.email=${to.email.toLowerCase()} and i.revoked_at is null and i.claimed_at is null and i.expires_on>${today})`,
		})
		.from(user)
		.where(eq(user.id, to.id));
	const { staff, homes, claimUntil } = row;
	if (claimUntil && !staff)
		return sendInvitation(
			{ email: to.email, setup: true, expiresOn: claimUntil },
			(written) => mail(written, tx),
		);
	ensure(
		staff || !homes,
		"The invitation to the home has expired or was withdrawn. Somebody who manages homes has to invite this person again under Properties.",
	);
	await mail(invitation(to), tx);
}
