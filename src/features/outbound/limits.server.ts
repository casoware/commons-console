import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import {
	type Actor,
	can,
	elevated,
	verified,
} from "../access/access-sql.server";
import type { Database } from "../properties/access.server";
import { covered, restricted, withheldAmong } from "./gate.server";
import { administers } from "./held.server";
import { confirmation, limits, sharedList } from "./model";
import {
	heldMail as held,
	mailRestriction as setting,
	sharedAddresses,
} from "./schema";

// Offices learn that mail is limited. Somebody with only a home does not.
const staff = (a: Actor) => and(verified(a), elevated(a.userId));

export async function limitStatus(database: Database, a: Actor) {
	const [row] = await database
		.select({
			limited: restricted,
			manage: can(a, "access.manage"),
			// Ask an administrator, once, whether this state is right.
			ask: sql<
				number | null
			>`case when ${can(a, "access.manage")} then (select r.revision from mail_restriction r where r.confirmed_at is null) end`,
		})
		.from(sql`(values(1)) as installation`)
		.where(staff(a));
	return row ?? { limited: false, manage: false, ask: null };
}
/** An administrator says that mail is limited, or open, on purpose. */
export async function confirmLimits(
	database: Database,
	a: Actor,
	revision: number,
) {
	return database.transaction(async (tx) => {
		const [saved] = await tx
			.update(setting)
			.set({ confirmedAt: new Date(), confirmedBy: a.userId })
			.where(
				and(
					administers(a),
					eq(setting.revision, revision),
					isNull(setting.confirmedAt),
				),
			)
			.returning({ limited: setting.limited });
		if (!saved) return false;
		await appendAuditEvent(tx, {
			actor: createAuditActor("user", a.userId),
			action: "mail.limits.confirm",
			subject: createAuditSubject("mail_restriction", "settings"),
			metadata: { officeId: a.officeId ?? null, limited: saved.limited },
		});
		return true;
	});
}
/** For a confirmation: which of these would be held. */
export async function heldAmong(
	database: Database,
	a: Actor,
	addresses: string[],
) {
	return (await limitStatus(database, a)).limited
		? withheldAmong(database, addresses)
		: [];
}

export async function readLimits(database: Database, a: Actor) {
	const [row] = await database
		.select({
			revision: setting.revision,
			limited: setting.limited,
			addresses: setting.addresses,
			domains: setting.domains,
			officeHolders: setting.officeHolders,
			held: sql<number>`(select count(*)::int from ${held} where ${held.state}='held')`,
		})
		.from(setting)
		.where(administers(a));
	if (!row) return null;
	const [reach] = await database
		.select({
			known: sql<number>`count(*)::int`,
			allowed: sql<number>`count(*) filter(where ${covered(sql`known.address`)})::int`,
		})
		.from(
			sql`(select lower(email) as address from person where email<>'' union select lower(email) from "user") known`,
		)
		.where(administers(a));
	return { ...row, reach };
}

export async function saveLimits(database: Database, a: Actor, raw: unknown) {
	const parsed = limits.safeParse(raw);
	if (!parsed.success)
		return {
			ok: false,
			message:
				"Check the lists. Enter whole addresses, and domains such as example.org.",
		};
	const { confirmation: typed, revision, ...values } = parsed.data;
	return database.transaction(async (tx) => {
		const current = and(administers(a), eq(setting.revision, revision));
		const [before] = await tx
			.select({ limited: setting.limited })
			.from(setting)
			.where(current)
			.for("update");
		if (!before)
			return {
				ok: false,
				message:
					"Settings changed or your access ended. Reload before editing again.",
			};
		if (
			before.limited &&
			!values.limited &&
			typed?.trim().toLowerCase() !== confirmation
		)
			return { ok: false, message: `Type “${confirmation}” to confirm.` };
		await tx
			.update(setting)
			.set({
				...values,
				revision: revision + 1,
				changedAt: new Date(),
				changedBy: a.userId,
				confirmedAt: new Date(),
				confirmedBy: a.userId,
			})
			.where(current);
		// Counts only. The audit record holds no address.
		await appendAuditEvent(tx, {
			actor: createAuditActor("user", a.userId),
			action: "mail.limits.update",
			subject: createAuditSubject("mail_restriction", "settings"),
			metadata: {
				officeId: a.officeId ?? null,
				before: before.limited,
				limited: values.limited,
				addresses: values.addresses.length,
				domains: values.domains.length,
				officeHolders: values.officeHolders,
			},
		});
		return { ok: true, message: "Saved." };
	});
}

const sharedRows = (reader: Pick<Database, "select">, a: Actor) =>
	reader
		.select({
			address: sharedAddresses.address,
			account: sql<
				string | null
			>`(select string_agg(u.name,', ') from "user" u where lower(u.email)=${sharedAddresses.address})`,
		})
		.from(sharedAddresses)
		.where(administers(a))
		.orderBy(asc(sharedAddresses.address));
export const readShared = (database: Database, a: Actor) =>
	sharedRows(database, a);

/** Replaces the list of addresses that more than one person reads. */
export async function saveShared(database: Database, a: Actor, raw: unknown) {
	const parsed = sharedList.safeParse(raw);
	if (!parsed.success)
		return { ok: false, message: "Enter whole addresses, one on each line." };
	const { before, addresses } = parsed.data;
	return database.transaction(async (tx) => {
		// The one row of the mail settings stands for the list as well.
		const [open] = await tx
			.select({ revision: setting.revision })
			.from(setting)
			.where(administers(a))
			.for("update");
		const known = open && (await sharedRows(tx, a)).map((r) => r.address);
		if (!known || known.join() !== [...before].sort().join())
			return {
				ok: false,
				message:
					"The list changed or your access ended. Reload before editing again.",
			};
		const added = addresses.filter((address) => !known.includes(address));
		const removed = known.filter((address) => !addresses.includes(address));
		if (removed.length)
			await tx
				.delete(sharedAddresses)
				.where(and(administers(a), inArray(sharedAddresses.address, removed)));
		if (added.length)
			await tx
				.insert(sharedAddresses)
				.values(added.map((address) => ({ address, createdBy: a.userId })));
		if (added.length || removed.length)
			// Counts only, as above.
			await appendAuditEvent(tx, {
				actor: createAuditActor("user", a.userId),
				action: "mail.shared.update",
				subject: createAuditSubject("mail_restriction", "settings"),
				metadata: {
					officeId: a.officeId ?? null,
					added: added.length,
					removed: removed.length,
				},
			});
		return { ok: true, message: "Saved." };
	});
}
