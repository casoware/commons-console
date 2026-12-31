import {
	and,
	asc,
	eq,
	getTableColumns,
	gt,
	isNull,
	lt,
	ne,
	sql,
} from "drizzle-orm";
import type { db } from "#/db";
import {
	association,
	delegations,
	accessGrants as grants,
	mailboxes,
	offices,
	session,
	sessionOffice,
	officeTerms as terms,
	user,
} from "#/db/schema";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { type Actor, active, assigned, can, verified } from "./access.server";
import { type Change, grantError } from "./permissions";

function officeMembership(actor: Actor) {
	return sql<boolean>`exists(select 1 from office_term t where t.office_id=${offices.id}
 and t.revoked_at is null and t.starts_at<=statement_timestamp() and t.ends_at>statement_timestamp()
 and (t.user_id=${actor.userId} or exists (
 select 1 from delegation d join access_grant g on d.grant_id=g.id
 where d.user_id=${actor.userId} and d.term_id=t.id and g.office_id=t.office_id
 and d.revoked_at is null and d.starts_at<=statement_timestamp() and d.ends_at>statement_timestamp()
 and g.revoked_at is null and g.starts_at<=statement_timestamp() and (g.ends_at is null or g.ends_at>statement_timestamp()))))`;
}

const manage = (actor: Actor) => can(actor, "access.manage");

export function createRegister(database: typeof db) {
	async function context(actor: Actor) {
		const [choices, available, [identity]] = await Promise.all([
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
		]);
		return {
			officeId: actor.officeId ?? null,
			displayName: identity?.name ?? null,
			choices,
			actions: available.map((row) => row.action),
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
			.select({ id: user.id })
			.from(user)
			.where(and(eq(user.id, actor.userId), rights));
		if (!viewer) return null;
		const [accounts, positions, appointments, permissions, deputies, boxes] =
			await Promise.all([
				database
					.select({ id: user.id, name: user.name, email: user.email })
					.from(user)
					.where(rights)
					.orderBy(asc(user.name)),
				database
					.select()
					.from(offices)
					.where(rights)
					.orderBy(asc(offices.title)),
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
			]);
		return { accounts, positions, appointments, permissions, deputies, boxes };
	}
	async function apply(actor: Actor, input: Change) {
		return database.transaction(async (tx) => {
			const rights = manage(actor);
			// Serialize register edits. Recheck authority after any wait for the lock.
			await tx.execute(
				sql`select pg_advisory_xact_lock(435975, 1) where ${rights}`,
			);
			const [manager] = await tx
				.select({ id: grants.id })
				.from(grants)
				.where(and(rights, assigned(actor), eq(grants.action, "access.manage")))
				.for("share");
			if (!manager) return false;
			const startsAt =
				"startsAt" in input && input.startsAt
					? new Date(input.startsAt)
					: new Date();
			const endsAt =
				"endsAt" in input && input.endsAt ? new Date(input.endsAt) : null;
			if (endsAt && endsAt <= startsAt) return false;
			let subject: string = input.kind;
			let record: { id: string } | undefined;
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
					const [position] = await tx
						.select()
						.from(offices)
						.where(and(rights, eq(offices.id, input.officeId)));
					if (!position) return false;
					const overlaps = await tx
						.select({ id: terms.id })
						.from(terms)
						.where(
							and(
								rights,
								eq(terms.officeId, input.officeId),
								position.kind === "committee"
									? eq(terms.userId, input.userId)
									: undefined,
								isNull(terms.revokedAt),
								lt(terms.startsAt, endsAt),
								gt(terms.endsAt, startsAt),
							),
						)
						.limit(1);
					if (overlaps.length) return false;
					[record] = await tx
						.insert(terms)
						.values({
							officeId: input.officeId,
							userId: input.userId,
							startsAt,
							endsAt,
						})
						.returning({ id: terms.id });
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
					const { role, action, userId, officeId, propertyId, mailboxId } =
						input;
					[record] = await tx
						.insert(grants)
						.values({
							role,
							action,
							userId,
							officeId,
							propertyId,
							mailboxId,
							startsAt,
							endsAt,
						})
						.returning({ id: grants.id });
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
			if (!record) return false;
			await appendAuditEvent(tx, {
				action: `access.${input.kind}`,
				actor: createAuditActor("user", actor.userId),
				subject: createAuditSubject(subject, record.id),
				metadata: { officeId: actor.officeId ?? null, role: "administrator" },
			});
			return true;
		});
	}
	return { context, read, selectOffice, apply };
}
