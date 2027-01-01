import { randomUUID } from "node:crypto";
import {
	and,
	asc,
	eq,
	getTableColumns,
	inArray,
	isNotNull,
	isNull,
	ne,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import type { db } from "#/db";
import {
	association,
	delegations,
	accessGrants as grants,
	mailboxes,
	officePresets,
	offices,
	session,
	sessionOffice,
	officeTerms as terms,
	user,
} from "#/db/schema";
import {
	appendAuditEvent,
	appendAuditEvents,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import {
	invitationLink,
	type NamedMail,
	queueMail,
} from "../account/mail.server";
import { restoreMailbox, retireMailbox } from "../mail/retire.server";
import { readsAny } from "../matters/access.server";
import { startNotices } from "../notifications/choices.server";
import { ensure, zone } from "../properties/access.server";
import { namedHomes } from "../properties/address";
import { properties } from "../properties/schema";
import { sentBy } from "../site/name.server";
import { type Actor, active, assigned, can, verified } from "./access.server";
import { serves } from "./access-sql.server";
import { type Change, grantError, type Role } from "./permissions";
import { grantDue, termDue } from "./review.server";
import { rightName } from "./rights";
import { askShared } from "./shared.server";
import { open } from "./spans";
import { rightLabels } from "./standard";
import { grantRights, missingRights } from "./standard.server";

const officeMembership = (actor: Actor) => serves(actor.userId, offices.id);

export const manage = (actor: Actor) => can(actor, "access.manage");

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
// Serialize register edits. Recheck authority after any wait for the lock.
export async function lockRegister(tx: Tx, actor: Actor) {
	const rights = manage(actor);
	await tx.execute(
		sql`select pg_advisory_xact_lock(435975, 1) where ${rights}`,
	);
	const [manager] = await tx
		.select({ id: grants.id })
		.from(grants)
		.where(and(rights, assigned(actor), eq(grants.action, "access.manage")))
		.for("share");
	return !!manager;
}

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

// Grants of one subject and scope that still count, now or later. Call it under
// the register lock.
export async function liveGrants(
	tx: Tx,
	rights: SQL<unknown>,
	of: {
		role: Role;
		userId?: string;
		officeId?: string;
		// Left out, grants of any scope count.
		propertyId?: string | null;
		mailboxId?: string | null;
	},
) {
	const same = (column: SQLWrapper, value?: string | null) =>
		sql`${column}::text is not distinct from ${value ?? null}::text`;
	const held = await tx
		.select({
			id: grants.id,
			action: grants.action,
			propertyId: grants.propertyId,
			mailboxId: grants.mailboxId,
			startsAt: grants.startsAt,
			endsAt: grants.endsAt,
		})
		.from(grants)
		.where(
			and(
				rights,
				eq(grants.role, of.role),
				same(grants.userId, of.userId),
				same(grants.officeId, of.officeId),
				"propertyId" in of ? same(grants.propertyId, of.propertyId) : undefined,
				"mailboxId" in of ? same(grants.mailboxId, of.mailboxId) : undefined,
				isNull(grants.revokedAt),
				sql`(${grants.endsAt} is null or ${grants.endsAt}>statement_timestamp())`,
			),
		)
		.orderBy(asc(grants.action), asc(grants.startsAt), asc(grants.id));
	const {
		rows: [clock],
	} = await tx.execute<{ now: Date }>(sql`select statement_timestamp() as now`);
	return { held, now: new Date(clock.now) };
}

export function createRegister(database: typeof db, mail = queueMail) {
	async function context(actor: Actor) {
		const [choices, available, [identity], [party]] = await Promise.all([
			database
				.select({ id: offices.id, title: offices.title })
				.from(offices)
				.where(and(verified(actor), officeMembership(actor)))
				.orderBy(asc(offices.title)),
			database
				.selectDistinct({ action: grants.action })
				.from(grants)
				.where(and(verified(actor), assigned(actor)))
				.orderBy(asc(grants.action)),
			database
				.select({ name: association.displayName })
				.from(association)
				.where(verified(actor)),
			// Somebody invited to one matter may hold no right to matters at all.
			database
				.select({ matters: readsAny(actor) })
				.from(sql`(values(1)) as rights`),
		]);
		return {
			officeId: actor.officeId ?? null,
			every: !!actor.seats,
			displayName: identity?.name ?? null,
			choices,
			actions: available.map((row) => row.action),
			matters: party.matters,
		};
	}
	async function selectOffice(actor: Actor, choice: string | "every" | null) {
		return database.transaction(async (tx) => {
			const [current] = await tx
				.select({ id: session.id })
				.from(session)
				.where(and(eq(session.id, actor.sessionId), verified(actor)))
				.for("update");
			if (!current) return false;
			if (choice) {
				const officeId = choice === "every" ? null : choice;
				const [selected] = await tx
					.select({ id: offices.id })
					.from(offices)
					.where(
						and(
							verified(actor),
							officeId ? eq(offices.id, officeId) : undefined,
							officeMembership(actor),
						),
					)
					.limit(1);
				if (!selected) return false;
				await tx
					.insert(sessionOffice)
					.values({ officeId, sessionId: actor.sessionId })
					.onConflictDoUpdate({
						target: sessionOffice.sessionId,
						set: { officeId },
					});
			} else {
				await tx
					.delete(sessionOffice)
					.where(
						and(eq(sessionOffice.sessionId, actor.sessionId), verified(actor)),
					);
			}
			return true;
		});
	}
	async function read(actor: Actor) {
		const rights = manage(actor);
		const [viewer] = await database
			.select({ id: user.id, zone: sql<string>`${zone}` })
			.from(user)
			.where(and(eq(user.id, actor.userId), rights));
		if (!viewer) return null;
		const [
			accounts,
			positions,
			appointments,
			permissions,
			deputies,
			boxes,
			homes,
			presets,
		] = await Promise.all([
			database
				.select({
					id: user.id,
					name: user.name,
					email: sql<string>`coalesce(${user.closedAddress},${user.email})`,
					verified: user.emailVerified,
					closed: sql<boolean>`${user.closedAt} is not null`,
				})
				.from(user)
				.where(rights)
				.orderBy(asc(user.name)),
			database.select().from(offices).where(rights).orderBy(asc(offices.title)),
			database
				.select({
					...getTableColumns(terms),
					active: active(terms),
					due: termDue,
				})
				.from(terms)
				.where(rights)
				.orderBy(asc(terms.startsAt)),
			database
				.select({
					...getTableColumns(grants),
					active: active(grants),
					due: grantDue,
				})
				.from(grants)
				.where(rights)
				.orderBy(asc(grants.action)),
			database
				.select({
					...getTableColumns(delegations),
					active: active(delegations),
				})
				.from(delegations)
				.where(rights)
				.orderBy(asc(delegations.startsAt)),
			database
				.select({
					id: mailboxes.id,
					title: mailboxes.title,
					address: mailboxes.address,
					aliases: mailboxes.aliases,
					retired: sql<boolean>`${mailboxes.retiredAt} is not null`,
				})
				.from(mailboxes)
				.where(rights)
				.orderBy(asc(mailboxes.title)),
			database
				.select({
					id: properties.id,
					lot: properties.lotId,
					street: properties.streetAddress,
					active: sql<boolean>`${properties.status}='active'`,
				})
				.from(properties)
				.where(rights),
			database
				.select({
					id: officePresets.id,
					name: officePresets.name,
					kind: officePresets.kind,
					actions: officePresets.actions,
					revision: officePresets.revision,
				})
				.from(officePresets)
				.where(rights)
				.orderBy(asc(officePresets.name)),
		]);
		return {
			zone: viewer.zone,
			accounts,
			positions,
			appointments,
			permissions,
			deputies,
			boxes,
			homes: namedHomes(homes, { lots: true }),
			presets,
		};
	}
	async function previewStandard(actor: Actor) {
		const [viewer] = await database
			.select({ id: user.id })
			.from(user)
			.where(and(eq(user.id, actor.userId), manage(actor)));
		if (!viewer) return null;
		const { approvals, missing, removed } = await missingRights(
			database,
			manage(actor),
		);
		const counts = new Map<string, number>();
		for (const { action } of missing) {
			const label = rightLabels[action] ?? action;
			counts.set(label, (counts.get(label) ?? 0) + 1);
		}
		return {
			accounts: new Set(approvals.map((row) => row.userId)).size,
			homes: new Set(approvals.map((row) => row.propertyId)).size,
			total: missing.length,
			rights: [...counts].map(([label, count]) => ({ label, count })),
			removed,
		};
	}
	async function applyStandard(actor: Actor, expected: number) {
		return database.transaction(async (tx) => {
			ensure(await lockRegister(tx, actor));
			// Approvals, revocations, endings and transfers lock the lot first. Hold
			// every approved lot so none can end between the check and the grant.
			await tx
				.select({ id: properties.id })
				.from(properties)
				.where(
					and(
						manage(actor),
						sql`exists(select 1 from home_invitation i join property_relationship r on r.id=i.relationship_id
 where r.property_id=${properties.id} and i.grant_id is not null and i.revoked_at is null)`,
					),
				)
				.orderBy(asc(properties.id))
				.for("update");
			const { missing } = await missingRights(tx, manage(actor));
			ensure(
				missing.length === expected,
				"Approvals or rights changed. Check the counts again.",
			);
			await grantRights(tx, missing);
			for (const id of new Set(missing.map((row) => row.invitationId))) {
				const added = missing.filter((row) => row.invitationId === id);
				await appendAuditEvent(tx, {
					action: "access.standard",
					actor: createAuditActor("user", actor.userId),
					subject: createAuditSubject("invitation", id),
					metadata: {
						officeId: actor.officeId ?? null,
						propertyId: added[0].propertyId,
						rights: added.map((row) => `${row.role} ${row.action}`),
					},
				});
			}
			return missing.length;
		});
	}
	async function apply(actor: Actor, input: Change) {
		return database.transaction(async (tx) => {
			const rights = manage(actor);
			if (!(await lockRegister(tx, actor))) return false;
			const startsAt =
				"startsAt" in input && input.startsAt
					? new Date(input.startsAt)
					: new Date();
			const endsAt =
				"endsAt" in input && input.endsAt ? new Date(input.endsAt) : null;
			if (endsAt && endsAt <= startsAt) return false;
			const expectedEnd =
				"expectedEnd" in input && input.expectedEnd
					? new Date(input.expectedEnd)
					: null;
			ensure(
				!expectedEnd || (expectedEnd > startsAt && expectedEnd > new Date()),
				"Choose an expected end after the start and after today.",
			);
			if ("userId" in input && input.userId) {
				const [closed] = await tx
					.select({ id: user.id })
					.from(user)
					.where(and(eq(user.id, input.userId), isNotNull(user.closedAt)));
				ensure(!closed, "This account is closed. Reopen it under Accounts.");
			}
			// A term has no end until a person gives it one. An officer's position has
			// one holder at a time, so a successor either takes over from a term or
			// waits until somebody ended it.
			async function appoint(
				officeId: string,
				userId: string,
				expectedEnd: Date,
				replaces?: string,
			) {
				const [position] = await tx
					.select()
					.from(offices)
					.where(and(rights, eq(offices.id, officeId)));
				if (!position) return;
				const holders = await tx
					.select({
						id: terms.id,
						userId: terms.userId,
						name: user.name,
						startsAt: terms.startsAt,
					})
					.from(terms)
					.innerJoin(user, eq(user.id, terms.userId))
					.where(
						and(
							rights,
							eq(terms.officeId, officeId),
							isNull(terms.revokedAt),
							sql`(${terms.endsAt} is null or ${terms.endsAt}>${startsAt})`,
						),
					)
					.orderBy(asc(terms.startsAt));
				const previous = holders.find((term) => term.id === replaces);
				ensure(
					!replaces || previous,
					"The term to take over from has ended. Refresh and try again.",
				);
				ensure(
					!previous || previous.startsAt < startsAt,
					"Choose a start after the start of the term it takes over from.",
				);
				const [other] = holders.filter(
					(term) =>
						term !== previous &&
						(position.kind === "officer" || term.userId === userId),
				);
				ensure(
					!other,
					`${other?.name} holds this position${other && other.startsAt > new Date() ? " from a later date" : ""}. End that term, or let the new one take over from it.`,
				);
				const [term] = await tx
					.insert(terms)
					.values({
						officeId,
						userId,
						startsAt,
						expectedEnd,
						replacesId: previous?.id,
					})
					.returning({ id: terms.id });
				if (previous)
					await tx
						.update(terms)
						.set({ endsAt: startsAt })
						.where(and(rights, eq(terms.id, previous.id)));
				details = {
					expectedEnd: expectedEnd.toISOString(),
					...(previous ? { replaces: previous.id } : {}),
				};
				return term;
			}
			let details: Record<string, string | null> = {};
			let subject: string = input.kind;
			let record: { id: string } | undefined;
			let records: { id: string }[] = [];
			switch (input.kind) {
				case "mailbox": {
					const { title, address, category, aliases } = input;
					const used = [address, ...aliases];
					if (new Set(used).size !== used.length) return false;
					// The register lock above serializes primary and alias reservations.
					const owners = await tx
						.select({
							title: mailboxes.title,
							address: mailboxes.address,
							aliases: mailboxes.aliases,
							retiredAt: mailboxes.retiredAt,
						})
						.from(mailboxes)
						.where(rights);
					const owner = owners.find((box) =>
						[box.address, ...box.aliases].some((a) => used.includes(a)),
					);
					ensure(
						!owner,
						`${owner?.title} already has one of these addresses.${owner?.retiredAt ? " It is retired. Restore it instead." : ""}`,
					);
					[record] = await tx
						.insert(mailboxes)
						.values({ title, address, kind: category, aliases })
						.returning({ id: mailboxes.id });
					break;
				}
				case "retire":
				case "restore": {
					const done = await (input.kind === "retire"
						? retireMailbox
						: restoreMailbox)(tx, rights, input.mailboxId);
					if (!done) return false;
					subject = "mailbox";
					details = done;
					record = { id: input.mailboxId };
					break;
				}
				case "office": {
					[record] = await tx
						.insert(offices)
						.values({ title: input.title, kind: input.type })
						.returning({ id: offices.id });
					break;
				}
				case "term": {
					if (!expectedEnd) return false;
					record = await appoint(
						input.officeId,
						input.userId,
						expectedEnd,
						input.replaces,
					);
					break;
				}
				case "extend": {
					subject = "term";
					const [before] = await tx
						.select({ expectedEnd: terms.expectedEnd })
						.from(terms)
						.where(and(rights, eq(terms.id, input.termId)))
						.for("update");
					[record] = await tx
						.update(terms)
						.set({ expectedEnd, remindedAt: null })
						.where(
							and(
								rights,
								eq(terms.id, input.termId),
								isNull(terms.revokedAt),
								isNull(terms.endsAt),
							),
						)
						.returning({ id: terms.id });
					ensure(record, "This term has ended. Appoint the person again.");
					details = {
						from: before.expectedEnd?.toISOString() ?? null,
						expectedEnd: input.expectedEnd,
					};
					break;
				}
				case "review": {
					subject = "grant";
					const keep = input.decision === "keep";
					ensure(
						!endsAt || (!keep && endsAt > new Date()),
						"Choose an end after today.",
					);
					const waiting = and(
						rights,
						inArray(grants.id, input.ids),
						isNull(grants.revokedAt),
						isNull(grants.endsAt),
						isNotNull(grants.expectedEnd),
					);
					const held = await tx
						.select({
							id: grants.id,
							role: grants.role,
							action: grants.action,
							userId: grants.userId,
							startsAt: grants.startsAt,
							expectedEnd: grants.expectedEnd,
						})
						.from(grants)
						.where(waiting)
						.for("update");
					ensure(
						held.length === new Set(input.ids).size,
						"Somebody decided on one of these rights already. Refresh and look again.",
					);
					ensure(
						keep ||
							!held.some(
								(g) =>
									g.action === "access.manage" && g.userId === actor.userId,
							),
						"Another administrator has to end your own right to manage access.",
					);
					ensure(
						!keep ||
							!held.some((g) => (g.role === "board") !== !!input.expectedEnd),
						"Set the expected end of a board term. Other rights have none.",
					);
					ensure(
						!endsAt || held.every((g) => g.startsAt < endsAt),
						"One of these rights starts later than that.",
					);
					records = await tx
						.update(grants)
						.set(
							keep
								? { expectedEnd, remindedAt: null }
								: endsAt
									? { endsAt, expectedEnd: null, remindedAt: null }
									: { revokedAt: sql`statement_timestamp()` },
						)
						.where(waiting)
						.returning({ id: grants.id });
					details = {
						decision: input.decision,
						from: held[0].expectedEnd?.toISOString() ?? null,
						expectedEnd: input.expectedEnd ?? null,
						endsAt: input.endsAt ?? null,
					};
					break;
				}
				case "invite": {
					const [known] = await tx
						.select({ id: user.id })
						.from(user)
						.where(and(rights, eq(user.email, input.email)));
					ensure(
						!known,
						"This address already has an account. Appoint that person or grant the access below.",
					);
					await askShared(tx, rights, input.email, !!input.shared);
					const invited = randomUUID();
					await tx
						.insert(user)
						.values({ id: invited, name: input.name, email: input.email });
					await startNotices(tx, invited);
					if (input.officeId) {
						ensure(
							expectedEnd &&
								(await appoint(
									input.officeId,
									invited,
									expectedEnd,
									input.replaces,
								)),
						);
					} else
						await tx.insert(grants).values(
							[...new Set(input.actions)].map((action) => ({
								userId: invited,
								role: "accountant" as const,
								action,
								startsAt,
								endsAt,
							})),
						);
					await mail(invitation(input), tx);
					subject = "user";
					record = { id: invited };
					break;
				}
				case "remind": {
					const [invited] = await tx
						.select({ id: user.id, name: user.name, email: user.email })
						.from(user)
						.where(
							and(
								rights,
								eq(user.id, input.userId),
								eq(user.emailVerified, false),
								isNull(user.closedAt),
							),
						);
					ensure(invited, "This person has already signed in.");
					await askShared(tx, rights, invited.email, !!input.shared);
					await mail(invitation(invited), tx);
					subject = "user";
					record = { id: invited.id };
					break;
				}
				case "grant": {
					if (grantError(input)) return false;
					if (input.mailboxId) {
						const [known] = await tx
							.select({ id: mailboxes.id })
							.from(mailboxes)
							.where(
								and(
									rights,
									eq(mailboxes.id, input.mailboxId),
									isNull(mailboxes.retiredAt),
								),
							);
						if (!known) return false;
					}

					if (input.officeId) {
						const [office] = await tx
							.select()
							.from(offices)
							.where(and(rights, eq(offices.id, input.officeId)));
						if (!office || office.kind !== input.role) return false;
					}
					const { role, userId, officeId, propertyId, mailboxId } = input;
					if (propertyId) {
						const [lot] = await tx
							.select({ status: properties.status })
							.from(properties)
							.where(and(rights, eq(properties.id, propertyId)))
							.for("share");
						ensure(lot, "That property is not in the register.");
						ensure(
							userId === undefined ||
								lot.status === "active" ||
								(role !== "owner" && role !== "resident"),
							"That property is inactive.",
						);
					}
					const { held, now } = await liveGrants(tx, rights, {
						role,
						userId,
						officeId,
						propertyId,
						mailboxId,
					});
					const wanted = {
						startsAt: input.startsAt ? startsAt : now,
						endsAt,
					};
					const added = [...new Set(input.actions)].map((action) => ({
						action,
						spans: open(
							held.filter((g) => g.action === action),
							wanted,
							now,
						),
					}));
					const already = added.filter((row) => !row.spans.length);
					ensure(
						!already.length,
						`This access is already granted: ${already.map((row) => rightName(row.action)).join(", ")}.`,
					);
					const created = await tx
						.insert(grants)
						.values(
							added.flatMap(({ action, spans }) =>
								spans.map((span) => ({
									role,
									action,
									userId,
									officeId,
									propertyId,
									mailboxId,
									expectedEnd,
									...span,
								})),
							),
						)
						.returning({ id: grants.id });
					records = created;
					break;
				}
				case "delegate": {
					if (!endsAt) return false;
					const [source] = await tx
						.select({ id: terms.id })
						.from(terms)
						.innerJoin(grants, eq(grants.officeId, terms.officeId))
						.where(
							and(
								rights,
								eq(terms.id, input.termId),
								eq(grants.id, input.grantId),
								ne(terms.userId, input.userId),
								isNull(terms.revokedAt),
								isNull(grants.revokedAt),
								sql`${terms.startsAt}<=${startsAt} and (${terms.endsAt} is null or ${terms.endsAt}>=${endsAt}) and ${grants.startsAt}<=${startsAt} and (${grants.endsAt} is null or ${grants.endsAt}>=${endsAt})`,
							),
						);
					if (!source) return false;
					[record] = await tx
						.insert(delegations)
						.values({
							grantId: input.grantId,
							userId: input.userId,
							termId: input.termId,
							startsAt,
							endsAt,
						})
						.returning({ id: delegations.id });
					break;
				}
				case "revoke": {
					subject = input.subject;
					const table =
						input.subject === "term"
							? terms
							: input.subject === "delegate"
								? delegations
								: grants;
					const ownAdministrator =
						table === grants
							? sql`not (${grants.action}='access.manage' and ${grants.userId}=${actor.userId})`
							: undefined;
					[record] = await tx
						.update(table)
						.set({ revokedAt: sql`statement_timestamp()` })
						.where(
							and(
								rights,
								eq(table.id, input.id),
								isNull(table.revokedAt),
								ownAdministrator,
							),
						)
						.returning({ id: table.id });
					// A successor who never began takes the end of the earlier term along.
					// That end was set for them, and nobody would be in office otherwise.
					if (record && table === terms)
						await tx.execute(
							sql`update office_term earlier set ends_at=null from office_term successor
 where successor.id=${record.id} and successor.starts_at>statement_timestamp() and earlier.id=successor.replaces_id
 and earlier.ends_at=successor.starts_at and earlier.revoked_at is null and ${rights}`,
						);
					break;
				}
			}
			if (record) records = [record];
			if (!records.length) return false;
			await appendAuditEvents(
				tx,
				records.map((row) => ({
					action: `access.${input.kind}`,
					actor: createAuditActor("user", actor.userId),
					subject: createAuditSubject(subject, row.id),
					metadata: {
						officeId: actor.officeId ?? null,
						role: "administrator",
						...details,
					},
				})),
			);
			return true;
		});
	}
	return { context, read, selectOffice, apply, previewStandard, applyStandard };
}
