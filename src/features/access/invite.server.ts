import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { db } from "#/db";
import { user } from "#/db/schema";
import {
	invitationLink,
	type NamedMail,
	type queueMail,
} from "../account/mail.server";
import {
	currentLink,
	ensure,
	formerHolder,
	formerPerson,
	invitedHomes,
	today,
} from "../properties/access.server";
import { sortHomes } from "../properties/address";
import { sendInvitation } from "../properties/residents.server";
import {
	invitations,
	propertyRelationships as links,
	properties,
} from "../properties/schema";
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
			`Sign in with this email address, ${to.email}. Press “Email me a sign-in message”, then use the code or the link in it. You then set up an authenticator app on your phone.`,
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
			former: formerHolder(sql`${to.id}`),
		})
		.from(user)
		.where(eq(user.id, to.id));
	const { staff, homes, former } = row;
	ensure(staff || !former, formerPerson);
	// The homes they can still claim, and until when.
	const open = staff
		? []
		: await tx
				.select({
					id: links.propertyId,
					expiresOn: sql<string>`max(${invitations.expiresOn})::text`,
				})
				.from(invitations)
				.innerJoin(links, eq(links.id, invitations.relationshipId))
				.innerJoin(properties, eq(properties.id, links.propertyId))
				.where(
					and(
						currentLink,
						eq(properties.status, "active"),
						eq(invitations.userId, to.id),
						eq(invitations.email, to.email.toLowerCase()),
						isNull(invitations.revokedAt),
						isNull(invitations.claimedAt),
						gt(invitations.expiresOn, today),
					),
				)
				.groupBy(links.propertyId);
	if (open.length) {
		const names = await invitedHomes(tx, to.id);
		return sendInvitation(
			{
				email: to.email,
				setup: true,
				homes: sortHomes(
					open.map(({ id, expiresOn }) => ({
						name: names.get(id) ?? "",
						expiresOn,
					})),
					(home) => home.name,
				),
			},
			(written) => mail(written, tx),
		);
	}
	ensure(
		staff || !homes,
		"The invitation to the home has expired or was withdrawn. Somebody who manages homes has to invite this person again under Properties.",
	);
	await mail(invitation(to), tx);
}
