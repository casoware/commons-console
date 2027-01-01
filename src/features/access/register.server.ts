import { randomUUID } from "node:crypto";
import {
	and,
	asc,
	eq,
	getTableColumns,
	gt,
	isNotNull,
	isNull,
	lt,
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
	type AccountMail,
	invitationLink,
	queueMail,
} from "../account/mail.server";
import { readsAny } from "../matters/access.server";
import { ensure, zone } from "../properties/access.server";
import { namedHomes } from "../properties/address";
import { properties } from "../properties/schema";
import { type Actor, active, assigned, can, verified } from "./access.server";
import { type Change, grantError, type Role } from "./permissions";
import { rightName } from "./rights";
import { askShared } from "./shared.server";
import { open } from "./spans";
import { rightLabels } from "./standard";
import { grantRights, missingRights } from "./standard.server";

function officeMembership(actor: Actor) {
	return sql<boolean>`exists(select 1 from office_term t where t.office_id=${offices.id}
 and t.revoked_at is null and t.starts_at<=statement_timestamp() and t.ends_at>statement_timestamp()
 and (t.user_id=${actor.userId} or exists (
 select 1 from delegation d join access_grant g on d.grant_id=g.id
 where d.user_id=${actor.userId} and d.term_id=t.id and g.office_id=t.office_id
 and d.revoked_at is null and d.starts_at<=statement_timestamp() and d.ends_at>statement_timestamp()
 and g.revoked_at is null and g.starts_at<=statement_timestamp() and (g.ends_at is null or g.ends_at>statement_timestamp()))))`;
}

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
const invitation = (to: { name: string; email: string }): AccountMail => ({
	to: to.email,
	subject: "Your Commons Console invitation",
	text: [
		`${to.name}, you have been invited to use Commons Console.`,
		`Open ${invitationLink("/sign-in", to.email)}`,
		`Sign in with this email address, ${to.email}. Choose a sign-in link or a code, and it arrives by email. You then set up an authenticator app on your phone.`,
		"If you did not expect this invitation, ignore this message.",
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
			displayName: identity?.name ?? null,
			choices,
			actions: available.map((row) => row.action),
			matters: party.matters,
		};
	}
	async function selectOffice(actor: Actor, officeId: string | null) {
		return database.transaction(async (tx) => {
			const [current] = await tx
				.select({ id: session.id })
				.from(session)
				.where(and(eq(session.id, actor.sessionId), verified(actor)))
				.for("update");
			if (!current) return false;
			if (officeId) {
				const [selected] = await tx
					.select({ id: offices.id })
					.from(offices)
					.where(
						and(
							verified(actor),
							eq(offices.id, officeId),
							officeMembership(actor),
						),
					);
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
				.select({ ...getTableColumns(terms), active: active(terms) })
				.from(terms)
				.where(rights)
				.orderBy(asc(terms.startsAt)),
			database
				.select({ ...getTableColumns(grants), active: active(grants) })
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
			if ("userId" in input && input.userId) {
				const [closed] = await tx
					.select({ id: user.id })
					.from(user)
					.where(and(eq(user.id, input.userId), isNotNull(user.closedAt)));
				ensure(!closed, "This account is closed. Reopen it under Accounts.");
			}
			async function appoint(officeId: string, userId: string, endsAt: Date) {
				const [position] = await tx
					.select()
					.from(offices)
					.where(and(rights, eq(offices.id, officeId)));
				if (!position) return;
				const overlaps = await tx
					.select({ id: terms.id })
					.from(terms)
					.where(
						and(
							rights,
							eq(terms.officeId, officeId),
							position.kind === "committee"
								? eq(terms.userId, userId)
								: undefined,
							isNull(terms.revokedAt),
							lt(terms.startsAt, endsAt),
							gt(terms.endsAt, startsAt),
						),
					)
					.limit(1);
				if (overlaps.length) return;
				const [term] = await tx
					.insert(terms)
					.values({ officeId, userId, startsAt, endsAt })
					.returning({ id: terms.id });
				return term;
			}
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
						.select({ address: mailboxes.address, aliases: mailboxes.aliases })
						.from(mailboxes)
						.where(rights);
					if (
						owners.some((box) =>
							[box.address, ...box.aliases].some((a) => used.includes(a)),
						)
					)
						return false;
					[record] = await tx
						.insert(mailboxes)
						.values({ title, address, kind: category, aliases })
						.returning({ id: mailboxes.id });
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
					if (!endsAt) return false;
					record = await appoint(input.officeId, input.userId, endsAt);
					break;
				}
				case "invite": {
					if (!endsAt) return false;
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
					if (input.officeId) {
						ensure(
							await appoint(input.officeId, invited, endsAt),
							"Somebody holds this position in that period.",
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
							.where(and(rights, eq(mailboxes.id, input.mailboxId)));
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
								sql`${terms.startsAt}<=${startsAt} and ${terms.endsAt}>=${endsAt} and ${grants.startsAt}<=${startsAt} and (${grants.endsAt} is null or ${grants.endsAt}>=${endsAt})`,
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
					metadata: { officeId: actor.officeId ?? null, role: "administrator" },
				})),
			);
			return true;
		});
	}
	return { context, read, selectOffice, apply, previewStandard, applyStandard };
}
