import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { accessGrants as grants, user } from "#/db/schema";
import {
	type Actor,
	can,
	under,
	verified,
} from "#/features/access/access.server";
import { askShared, SharedAddress } from "#/features/access/shared.server";
import { grantRights, missingRights } from "#/features/access/standard.server";
import { provision } from "#/features/association/provision.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { refusalText } from "#/lib/fault.server";
import {
	currentLink,
	type Database,
	endRights,
	endTime,
	ensure,
	ownsProfile,
	postalAddress,
	today,
} from "./access.server";
import { globalManager, pendingCheck } from "./households.server";
import { householdInput } from "./input";
import { keepPreferences } from "./preferences.server";
import {
	contactChoices as choices,
	deliveryContacts as contacts,
	contactCorrections as corrections,
	invitations as invites,
	contactIssues as issues,
	propertyRelationships as links,
	people,
	properties,
} from "./schema";

type Invitation = {
	welcome?: string;
	documents?: string[];
	email: string;
	setup: boolean;
	expiresOn: string;
};
export async function sendInvitation(
	{ email, setup, expiresOn, welcome, documents }: Invitation,
	hand?: typeof import("#/features/account/mail.server").deliverMail,
) {
	const { env } = await import("#/env");
	const { invitationLink, queueMail } = await import(
		"#/features/account/mail.server"
	);
	const { sentBy } = await import("#/features/site/name.server");
	await (hand ?? queueMail)((name) => ({
		to: email,
		subject: `Your invitation to ${name}`,
		text: [
			`Open ${invitationLink("/app/resident", email)}`,
			setup
				? `Sign in with this email address, ${email}. You need no password. Choose a sign-in link or a code, and it arrives by email.`
				: "Sign in with your existing account.",
			`Press Claim invitation before ${expiresOn}. Access requires approval.`,
			...(welcome ? [welcome] : []),
			...(documents ?? []).map(
				(id) => new URL(`/api/documents?version=${id}`, env.APP_BASE_URL).href,
			),
			"If you did not expect this invitation, ignore this message.",
			sentBy(name, "the association invited this address for a home"),
		].join("\n\n"),
	}));
}

const requires = (action: string) =>
	action === "invite"
		? "properties.invite"
		: action === "decide"
			? "properties.approve"
			: "properties.correct";
export async function updateHousehold(
	db: Database,
	actor: Actor,
	raw: unknown,
	send = sendInvitation,
) {
	const parsed = householdInput.safeParse(raw);
	if (!parsed.success)
		return { ok: false, message: "Check required fields and dates." };
	const input = parsed.data;
	try {
		let ended = "";
		const invitation = await db.transaction(
			async (tx): Promise<Invitation | undefined> => {
				const createdBy = actor.userId;
				const now = sql<Date>`statement_timestamp()`;
				const propertyId = "propertyId" in input ? input.propertyId : null;
				const acting =
					input.action === "claim"
						? actor
						: under(actor, requires(input.action), { propertyId });
				async function audit(subject: string, id: string) {
					await appendAuditEvent(tx, {
						action: `household.${"decision" in input ? input.decision : input.action}`,
						actor: createAuditActor("user", createdBy),
						subject: createAuditSubject(subject, id),
						metadata: {
							officeId: acting.officeId ?? null,
							propertyId,
						},
					});
				}
				if (input.action === "claim") {
					ensure(!actor.officeId);
					const [saved] = await tx
						.update(invites)
						.set({ claimedAt: now })
						.where(
							and(
								verified(actor),
								eq(invites.id, input.invitationId),
								eq(invites.userId, createdBy),
								isNull(invites.claimedAt),
								sql`exists(select 1 from ${user} cross join ${links}
       join ${properties} on ${properties.id}=${links.propertyId}
       join ${people} on ${people.id}=${links.personId}
       where ${user.id}=${invites.userId} and ${links.id}=${invites.relationshipId} and ${pendingCheck})`,
							),
						)
						.returning({ id: invites.id });
					ensure(saved);
					await audit("invitation", saved.id);
					return;
				}
				if ("propertyId" in input) {
					const propertyId = input.propertyId;
					const required = requires(input.action);
					const [lot] = await tx
						.select({
							status: properties.status,
							date: sql<string>`to_char(${today},'YYYY-MM-DD')`,
						})
						.from(properties)
						.where(
							and(
								eq(properties.id, propertyId),
								can(actor, "properties.view", { propertyId }),
								can(actor, required, { propertyId }),
							),
						)
						.for("update");
					ensure(lot);
					if (input.action === "decide") {
						const [pending] = await tx
							.select({
								id: invites.id,
								personId: people.id,
								userId: user.id,
								role: links.role,
								endsOn: links.endsOn,
							})
							.from(invites)
							.innerJoin(user, eq(invites.userId, user.id))
							.innerJoin(links, eq(invites.relationshipId, links.id))
							.innerJoin(people, eq(links.personId, people.id))
							.innerJoin(properties, eq(properties.id, links.propertyId))
							.where(
								and(
									eq(invites.id, input.invitationId),
									eq(links.propertyId, propertyId),
									isNull(invites.revokedAt),
									can(actor, required, { propertyId: links.propertyId }),
									input.decision === "approve"
										? sql`${pendingCheck} and ${invites.claimedAt} is not null and ${invites.userId}<>${actor.userId}`
										: undefined,
								),
							)
							.for("update");
						ensure(pending);
						if (input.decision === "revoke") {
							await endRights(tx, pending.id, now);
							await tx
								.update(invites)
								.set({ revokedAt: now, revokedBy: createdBy })
								.where(eq(invites.id, pending.id));
						} else {
							// The locked person and account serialize approvals across multiple homes.
							const [conflict] = await tx
								.select({ id: invites.id })
								.from(invites)
								.innerJoin(links, eq(links.id, invites.relationshipId))
								.innerJoin(grants, eq(grants.id, invites.grantId))
								.where(sql`${invites.revokedAt} is null and ${grants.revokedAt} is null and ${currentLink}
        and ((${invites.userId}=${pending.userId}) <> (${links.personId}=${pending.personId}))`)
								.limit(1);
							ensure(
								!conflict,
								"Another active approval links this person or account. Review access first.",
							);
							const [grant] = await tx
								.insert(grants)
								.values({
									userId: pending.userId,
									role: pending.role === "owner" ? "owner" : "resident",
									propertyId,
									action: "home.view",
									endsAt: pending.endsOn ? endTime(pending.endsOn) : null,
								})
								.returning({ id: grants.id });
							await tx
								.update(invites)
								.set({
									approvedAt: now,
									approvedBy: createdBy,
									grantId: grant.id,
								})
								.where(eq(invites.id, pending.id));
							const { missing } = await missingRights(
								tx,
								can(actor, required, { propertyId: links.propertyId }),
								pending.id,
							);
							await grantRights(tx, missing);
						}
						await audit("invitation", pending.id);
						return;
					}
					const relationshipId = input.relationshipId;
					const [person] = await tx
						.select({
							name: people.name,
							kind: people.kind,
							email: people.email,
						})
						.from(links)
						.innerJoin(people, eq(links.personId, people.id))
						.where(
							and(
								eq(links.propertyId, propertyId),
								eq(links.id, relationshipId),
								currentLink,
								can(actor, required, { propertyId: links.propertyId }),
							),
						)
						.for("update");
					ensure(person && lot.status === "active");
					if (input.action === "delivery") {
						if (input.role === "primary")
							await tx
								.delete(contacts)
								.where(
									and(
										eq(contacts.propertyId, propertyId),
										eq(contacts.primary, true),
									),
								);
						if (input.role === "remove")
							await tx
								.delete(contacts)
								.where(eq(contacts.relationshipId, relationshipId));
						else
							await tx
								.insert(contacts)
								.values({
									propertyId,
									relationshipId,
									primary: input.role === "primary",
									createdBy,
								})
								.onConflictDoUpdate({
									target: contacts.relationshipId,
									set: {
										primary: input.role === "primary",
										createdBy,
										createdAt: now,
									},
								});
						await audit("relationship", relationshipId);
						return;
					}
					ensure(
						person.kind === "individual" && person.email,
						"Record an individual and email address first.",
					);
					ensure(
						input.expiresOn > lot.date,
						"Choose a future expiration date.",
					);
					const email = person.email.toLowerCase();
					const [active] = await tx
						.select({ id: invites.id })
						.from(invites)
						.leftJoin(grants, eq(grants.id, invites.grantId))
						.where(
							and(
								eq(invites.relationshipId, relationshipId),
								isNull(invites.revokedAt),
								sql`((${invites.grantId} is null and ${invites.expiresOn}>${today} and ${invites.email}=${email})
      or (${invites.grantId} is not null and ${grants.revokedAt} is null and (${grants.endsAt} is null or ${grants.endsAt}>statement_timestamp())))`,
							),
						);
					ensure(!active, "Revoke the existing invitation or approval first.");
					await askShared(
						tx,
						can(actor, required, { propertyId: sql`${propertyId}` }),
						email,
						!!input.shared,
					);
					await provision(tx, { name: person.name, email });
					const [candidate] = await tx
						.select({ id: user.id, verified: user.emailVerified })
						.from(user)
						.where(eq(user.email, email))
						.for("update");
					ensure(candidate);
					const [created] = await tx
						.insert(invites)
						.values({
							relationshipId,
							userId: candidate.id,
							email,
							expiresOn: input.expiresOn,
							createdBy,
						})
						.returning({ id: invites.id });
					await audit("invitation", created.id);
					return {
						email,
						expiresOn: input.expiresOn,
						setup: !candidate.verified,
					};
				}
				const personId = input.personId;
				const [person] = await tx
					.select({
						revision: people.revision,
						email: people.email,
						phone: people.phone,
						postal: postalAddress(),
						date: sql<string>`to_char(${today},'YYYY-MM-DD')`,
					})
					.from(people)
					.where(
						and(
							eq(people.id, personId),
							input.action === "request"
								? ownsProfile(actor, people.id)
								: input.action === "choices"
									? sql`(${globalManager(actor)} or ${ownsProfile(actor, people.id)})`
									: globalManager(actor),
						),
					)
					.for("update");
				ensure(person);
				const stale = "Contact details changed. Refresh before saving.";
				if ("revision" in input)
					ensure(person.revision === input.revision, stale);
				switch (input.action) {
					case "choices": {
						const { action, previous, confirm, ...values } = input;
						const [prior] = await tx
							.select()
							.from(choices)
							.where(eq(choices.personId, personId))
							.orderBy(desc(choices.id))
							.limit(1);
						ensure(previous === (prior?.id ?? 0), stale);
						ensure(
							!(values.emailNotice || values.optionalNews) || person.email,
							"An email address is required for email notices.",
						);
						ensure(
							values.shareName ||
								!(
									values.shareEmail ||
									values.shareAddress ||
									values.sharePhone
								),
							"Include your name to share contact details.",
						);
						const confirmedOn = confirm
							? person.date
							: prior?.revision === person.revision
								? prior.confirmedOn
								: null;
						await tx
							.insert(choices)
							.values({ ...values, createdBy, confirmedOn });
						break;
					}
					case "request": {
						const { action, ...values } = input;
						const [saved] = await tx
							.insert(corrections)
							.values({ ...values, createdBy })
							.onConflictDoNothing()
							.returning({ id: corrections.id });
						ensure(saved, "A correction is already pending.");
						break;
					}
					case "review": {
						const [request] = await tx
							.update(corrections)
							.set({
								reviewedAt: now,
								reviewedBy: createdBy,
								accepted: input.decision === "accept",
							})
							.where(
								and(
									eq(corrections.id, input.correctionId),
									eq(corrections.personId, personId),
									isNull(corrections.reviewedAt),
									sql`${corrections.createdBy}<>${createdBy}`,
								),
							)
							.returning();
						ensure(request);
						if (input.decision === "accept") {
							ensure(request.revision === person.revision, stale);
							const { phone, email, mailingAddress } = request;
							await tx
								.update(people)
								.set({
									phone,
									email,
									mailingAddress,
									revision: person.revision + 1,
								})
								.where(eq(people.id, personId));
							ended = await keepPreferences(tx, personId, createdBy);
						}
						break;
					}
					case "report": {
						const address =
							input.channel === "email" ? person.email : person.postal;
						ensure(address, "Record the address first.");
						ensure(
							input.occurredOn <= person.date,
							"Choose today or an earlier date.",
						);
						await tx.insert(issues).values({
							personId,
							channel: input.channel,
							address,
							occurredOn: input.occurredOn,
							createdBy,
						});
						break;
					}
					case "resolve": {
						const [saved] = await tx
							.update(issues)
							.set({ resolvedAt: now, resolvedBy: createdBy })
							.where(
								and(
									eq(issues.personId, personId),
									eq(issues.id, input.issueId),
									isNull(issues.resolvedAt),
								),
							)
							.returning({ id: issues.id });
						ensure(saved);
					}
				}
				await audit("person", personId);
			},
		);
		if (invitation) {
			try {
				await send(invitation);
			} catch {
				return {
					ok: true,
					message:
						"Invitation recorded. Email delivery unconfirmed. Check delivery before revoking and sending again.",
				};
			}
		}
		return {
			ok: true,
			message: invitation
				? "Invitation queued for delivery."
				: ["Saved.", ended].filter(Boolean).join(" "),
		};
	} catch (error) {
		return {
			ok: false,
			shared: error instanceof SharedAddress,
			message: refusalText(error, "Could not save. Refresh and try again."),
		};
	}
}
