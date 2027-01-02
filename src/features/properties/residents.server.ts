import {
	and,
	eq,
	isNull,
	ne,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import { accessGrants as grants, user } from "#/db/schema";
import {
	type Actor,
	can,
	under,
	verified,
} from "#/features/access/access.server";
import { type Notify, notify } from "#/features/access/review.server";
import { askShared, SharedAddress } from "#/features/access/shared.server";
import { grantRights, missingRights } from "#/features/access/standard.server";
import { provision } from "#/features/association/provision.server";
import { displayDay } from "#/features/ownership/model";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { refusalText } from "#/lib/fault.server";
import { filePath } from "../references/kinds";
import {
	currentLink,
	type Database,
	endRights,
	endTime,
	ensure,
	formerPerson,
	globalManager,
	invitedHomes,
	ownsProfile,
	pendingCheck,
	postalAddress,
	today,
} from "./access.server";
import { carried, latestChoice, recordAnswer } from "./communication.server";
import { householdInput } from "./input";
import { keepPreferences } from "./preferences.server";
import { ownRequest } from "./requests";
import {
	askApprovers,
	claimWaits,
	lockRequests,
	tellAsker,
} from "./requests.server";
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
export type Invitation = {
	welcome?: string;
	// The references of files to read.
	documents?: string[];
	email: string;
	setup: boolean;
	// Each home by its address, and the day on which its invitation ends.
	homes: { name: string; expiresOn: string }[];
};
export async function sendInvitation(
	{ email, setup, homes, welcome, documents }: Invitation,
	hand?: typeof import("#/features/account/mail.server").deliverMail,
) {
	const { env } = await import("#/env");
	const { invitationLink, queueMail } = await import(
		"#/features/account/mail.server"
	);
	const { sentBy } = await import("#/features/site/name.server");
	const [first] = homes;
	await (hand ?? queueMail)((name) => ({
		to: email,
		subject: `Your invitation to ${name}`,
		// The address of the home stays out of the subject.
		text: [
			homes.length === 1
				? `This invitation from ${name} is for your home, ${first.name}.`
				: `This invitation from ${name} is for these homes:\n${homes.map((home) => `- ${home.name}, before ${displayDay(home.expiresOn)}`).join("\n")}`,
			`Open ${invitationLink("/app/resident", email)}`,
			setup
				? `Sign in with this email address, ${email}. You need no password. Press “Email me a sign-in message”, then use the code or the link in it.`
				: "Sign in with your existing account.",
			homes.length === 1
				? `Press Claim invitation before ${displayDay(first.expiresOn)}. A board member then approves your access to ${first.name}.`
				: "Press Claim invitation at each home before its date. A board member then approves your access to it.",
			...(welcome ? [welcome] : []),
			...(documents ?? []).map(
				(reference) =>
					new URL(filePath("documents", reference), env.APP_BASE_URL).href,
			),
			"The first time you sign in, you are asked how you want to receive communication from the association.",
			"If you did not expect this invitation, ignore this message.",
			sentBy(
				name,
				homes.length === 1
					? "the association invited this address for a home"
					: "the association invited this address for these homes",
			),
		].join("\n\n"),
	}));
}

/**
 * Records an invitation to one home, with an account for the address if there is
 * none. The caller checked the right and locked the person and the relationship,
 * which has to be a current one. It is mail about an account: it goes to the
 * address on file whatever the person chose for other mail.
 */
export async function openInvitation(
	tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
	{
		permit,
		relationshipId,
		name,
		expiresOn,
		shared,
		createdBy,
		...to
	}: {
		permit: SQL;
		relationshipId: string;
		name: string;
		email: string;
		expiresOn: string;
		shared: boolean;
		createdBy: string;
	},
) {
	const email = to.email.toLowerCase();
	const [link] = await tx
		.select({
			current: sql<boolean>`(${currentLink} and ${properties.status}='active')`,
		})
		.from(links)
		.innerJoin(properties, eq(properties.id, links.propertyId))
		.where(and(eq(links.id, relationshipId), permit));
	ensure(link?.current, formerPerson);
	const [active] = await tx
		.select({ id: invites.id })
		.from(invites)
		.leftJoin(grants, eq(grants.id, invites.grantId))
		.where(
			and(
				eq(invites.relationshipId, relationshipId),
				isNull(invites.revokedAt),
				openFor(sql`${email}`),
			),
		);
	ensure(!active, "Revoke the existing invitation or approval first.");
	await askShared(tx, permit, email, shared);
	await provision(tx, { name, email });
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
			expiresOn,
			createdBy,
		})
		.returning({ id: invites.id });
	return {
		id: created.id,
		email,
		userId: candidate.id,
		verified: candidate.verified,
	};
}
/** An invitation that still waits for this address, or the access it led to. */
export const openFor = (email: SQLWrapper) =>
	sql<boolean>`((${invites.grantId} is null and ${invites.expiresOn}>${today} and ${invites.email}=lower(${email}))
 or (${invites.grantId} is not null and ${grants.revokedAt} is null and (${grants.endsAt} is null or ${grants.endsAt}>statement_timestamp())))`;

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
	tell: Notify = notify,
) {
	const parsed = householdInput.safeParse(raw);
	if (!parsed.success)
		return { ok: false, message: "Check required fields and dates." };
	const input = parsed.data;
	try {
		let note = "";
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
							...("reason" in input && input.reason
								? { reason: input.reason }
								: {}),
							...("electronic" in input
								? { electronic: input.electronic }
								: {}),
						},
					});
				}
				if (input.action === "claim" || input.action === "request")
					await lockRequests(tx);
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
						.returning({
							id: invites.id,
							propertyId: sql<string>`(select home.property_id from property_relationship home where home.id=${invites.relationshipId})`,
						});
					ensure(saved);
					await audit("invitation", saved.id);
					await askApprovers(tx, tell);
					const home = (await invitedHomes(tx, createdBy)).get(
						saved.propertyId,
					);
					note = `Request sent for ${home}. A board member approves it, and you get a notice then.`;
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
								waits: claimWaits,
								own: sql<boolean>`${invites.userId}=${actor.userId}`,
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
									input.decision === "revoke" ? undefined : claimWaits,
								),
							)
							.for("update");
						ensure(pending);
						// Checked again in the statement that decides.
						const other = ne(invites.userId, createdBy);
						if (input.decision !== "revoke") ensure(!pending.own, ownRequest);
						if (input.decision === "revoke") {
							ensure(
								!pending.waits || pending.own,
								"This person waits for an answer. Refuse the request and give the reason.",
							);
							await endRights(tx, pending.id, now);
							await tx
								.update(invites)
								.set({ revokedAt: now, revokedBy: createdBy })
								.where(eq(invites.id, pending.id));
						} else if (input.decision === "refuse") {
							ensure(input.reason, "Give a reason. The person reads it.");
							const [refused] = await tx
								.update(invites)
								.set({ revokedAt: now, revokedBy: createdBy })
								.where(
									and(
										eq(invites.id, pending.id),
										isNull(invites.approvedAt),
										other,
									),
								)
								.returning({ id: invites.id });
							ensure(refused);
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
							const [approved] = await tx
								.update(invites)
								.set({
									approvedAt: now,
									approvedBy: createdBy,
									grantId: grant.id,
								})
								.where(and(eq(invites.id, pending.id), other))
								.returning({ id: invites.id });
							ensure(approved, ownRequest);
							const { missing } = await missingRights(
								tx,
								can(actor, required, { propertyId: links.propertyId }),
								pending.id,
							);
							await grantRights(tx, missing);
						}
						await audit("invitation", pending.id);
						if (input.decision !== "revoke") {
							const names = await invitedHomes(tx, pending.userId);
							await tellAsker(
								tx,
								{
									userId: pending.userId,
									approved: input.decision === "approve",
									reason: input.reason,
									home: {
										name: names.get(propertyId) ?? "",
										role: pending.role,
									},
								},
								tell,
							);
						}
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
					ensure(
						person && lot.status === "active",
						input.action === "invite" ? formerPerson : undefined,
					);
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
					const created = await openInvitation(tx, {
						permit: can(actor, required, { propertyId: sql`${propertyId}` }),
						relationshipId,
						name: person.name,
						email: person.email,
						expiresOn: input.expiresOn,
						shared: !!input.shared,
						createdBy,
					});
					await audit("invitation", created.id);
					const names = await invitedHomes(tx, created.userId);
					return {
						email: created.email,
						homes: [
							{
								name: names.get(propertyId) ?? "",
								expiresOn: input.expiresOn,
							},
						],
						setup: !created.verified,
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
						const prior = await latestChoice(tx, personId);
						ensure(previous === (prior?.id ?? 0), stale);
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
						await tx.insert(choices).values({
							...values,
							...carried(prior, person.revision),
							createdBy,
							confirmedOn,
						});
						break;
					}
					case "communication": {
						const prior = await latestChoice(tx, personId);
						ensure(input.previous === (prior?.id ?? 0), stale);
						await recordAnswer(
							tx,
							{ id: personId, ...person },
							input.electronic,
							createdBy,
						);
						break;
					}
					case "request": {
						const { action, ...values } = input;
						const [saved] = await tx
							.insert(corrections)
							// Not the start of the transaction, which waited for its turn.
							.values({ ...values, createdBy, createdAt: now })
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
						await tellAsker(
							tx,
							{
								userId: request.createdBy,
								approved: input.decision === "accept",
								reason: input.reason,
							},
							tell,
						);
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
							note = await keepPreferences(tx, personId, createdBy);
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
				if (input.action === "request") await askApprovers(tx, tell);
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
				: input.action === "claim"
					? note
					: ["Saved.", note].filter(Boolean).join(" "),
		};
	} catch (error) {
		return {
			ok: false,
			shared: error instanceof SharedAddress,
			message: refusalText(error, "Could not save. Refresh and try again."),
		};
	}
}
