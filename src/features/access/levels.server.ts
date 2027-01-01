import { and, eq, inArray, isNull, type SQLWrapper, sql } from "drizzle-orm";
import type { db } from "#/db";
import { accessGrants as grants, user } from "#/db/schema";
import { ensure } from "../properties/access.server";
import {
	type Actor,
	active,
	can,
	canQueued,
	elevated,
	type JobActor,
} from "./access-sql.server";
import { administratorRights, type Help, type Level } from "./levels";
import type { Action } from "./permissions";
import { open } from "./spans";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Person = SQLWrapper | string;

// A level that starts later protects its account from today on.
const ahead = sql`level.revoked_at is null and (level.ends_at is null or level.ends_at>statement_timestamp())`;
/** Holds all administration, or was nominated to accept it. */
export const isSuperuser = (person: Person) =>
	sql<boolean>`(exists(select 1 from access_grant level where level.user_id=${person} and level.action='access.manage' and ${ahead})
 or exists(select 1 from association nominee where nominee.administrator_id=${person} and nominee.accepted_at is null))`;
export const isAdministrator = (person: Person) =>
	sql<boolean>`exists(select 1 from access_grant level where level.user_id=${person} and level.action like 'accounts.%' and ${ahead})`;
export const levelOf = (person: Person) =>
	sql<Level | null>`case when ${isSuperuser(person)} then 'superuser' when ${isAdministrator(person)} then 'administrator' end`;
/**
 * The level somebody has at this moment, for the screens. It opens nothing.
 * Whoever is about to accept the administration is called superuser too.
 */
export const levelNow = (person: Person) =>
	sql<Level | null>`(select case when bool_or(${grants.action}='access.manage') or exists(select 1 from association nominee where nominee.administrator_id=${person} and nominee.accepted_at is null) then 'superuser' when bool_or(${grants.action} like 'accounts.%') then 'administrator' end
 from ${grants} where ${grants.userId}=${person} and ${active(grants)})`;

/**
 * This account holds an office or a right and has no authenticator yet. Whoever
 * reads its mail could set one up and use them.
 */
const unfinished = (person: Person) =>
	sql<boolean>`(${elevated(person)} and not exists(select 1 from "user" enrolled where enrolled.id=${person} and enrolled.two_factor_enabled))`;

/** May see accounts at all, whoever they belong to. */
export const helpsAnybody = (a: Actor, help: Help) =>
	sql<boolean>`(${can(a, "access.manage")} or ${can(a, `accounts.${help}`)})`;

// The one rule for helping with an account. A superuser helps everybody. An
// Administrator never touches a superuser, and of another Administrator only
// the personal settings. Everything else here decides how somebody signs in.
function rule(may: (action: string) => SQLWrapper, help: Help, person: Person) {
	const beyond = [
		isSuperuser(person),
		...(help === "settings" ? [] : [isAdministrator(person)]),
		...(help === "address" ? [unfinished(person)] : []),
	];
	return sql<boolean>`(${may("access.manage")} or (${may(`accounts.${help}`)} and not (${sql.join(beyond, sql` or `)})))`;
}
export const helps = (a: Actor, help: Help, person: Person) =>
	rule((action) => can(a, action), help, person);
/** For every account in a list, with what `mayHelp` found about the viewer. */
export const helpsAmong = (may: May, help: Help, person: Person) =>
	rule((action) => sql`${may[action] ?? false}`, help, person);
type May = Partial<Record<string, boolean>>;
/** Each right behind `helps`, answered once for the whole query. */
export const mayHelp = (a: Actor) =>
	sql<May>`jsonb_build_object(${sql.join(
		["access.manage", ...administratorRights].flatMap((action) => [
			sql`${action}::text`,
			can(a, action as Action),
		]),
		sql`,`,
	)})`;
/** The same for something the person asked for earlier. */
export const stillHelps = (a: JobActor, help: Help, person: Person) =>
	rule((action) => canQueued(a, action), help, person);

/** Why `helps` refuses an account, for the Administrator who asked. */
export async function whyNot(tx: Pick<typeof db, "select">, userId: string) {
	const [row] = await tx
		.select({ level: levelOf(userId), unfinished: unfinished(userId) })
		.from(sql`(values(1)) as account`);
	if (row.level)
		return `This is the account of ${row.level === "superuser" ? "a superuser" : "another Administrator"}. Only a superuser can help with it.`;
	if (row.unfinished)
		return "This person holds an office or a right and has no authenticator yet. Whoever reads the new address could use it, so only a superuser can change the address.";
	return "Your access has changed. Refresh and try again.";
}

/**
 * Apply the preset “Administrator” to a person, or end it. Call it under the
 * register lock, which only a superuser gets.
 */
export async function setLevel(
	tx: Tx,
	rights: SQLWrapper,
	{ userId, administrator }: { userId: string; administrator: boolean },
) {
	const [person] = await tx
		.select({
			superuser: isSuperuser(userId),
			now: sql<string>`statement_timestamp()`,
		})
		.from(user)
		.where(and(sql`${rights}`, eq(user.id, userId), isNull(user.closedAt)))
		.for("update");
	ensure(person, "This account is not available.");
	const own = and(
		sql`${rights}`,
		eq(grants.userId, userId),
		inArray(grants.action, [...administratorRights]),
		isNull(grants.revokedAt),
		sql`(${grants.endsAt} is null or ${grants.endsAt}>statement_timestamp())`,
	);
	if (!administrator) {
		const ended = await tx
			.update(grants)
			.set({ revokedAt: sql`statement_timestamp()` })
			.where(own)
			.returning({ id: grants.id });
		ensure(ended.length, "This person is not an Administrator.");
		return;
	}
	ensure(
		!person.superuser,
		"This person is a superuser, who can do all of it already.",
	);
	const held = await tx
		.select({
			action: grants.action,
			startsAt: grants.startsAt,
			endsAt: grants.endsAt,
		})
		.from(grants)
		.where(own);
	const now = new Date(person.now);
	const missing = administratorRights.flatMap((action) =>
		open(
			held.filter((grant) => grant.action === action),
			{ startsAt: now, endsAt: null },
			now,
		).map((span) => ({ ...span, action })),
	);
	ensure(missing.length, "This person is an Administrator already.");
	await tx
		.insert(grants)
		.values(missing.map((row) => ({ ...row, userId, role: "administrator" })));
}

/**
 * Call this before any of these grants ends. Somebody else who can sign in
 * always stays superuser, and nobody ends their own.
 */
export async function keepSuperuser(tx: Tx, actor: Actor, ids: string[]) {
	const ending = await tx
		.select({ userId: grants.userId })
		.from(grants)
		.where(and(inArray(grants.id, ids), eq(grants.action, "access.manage")));
	if (!ending.length) return;
	const [other] = await tx
		.select({ id: grants.id })
		.from(grants)
		.innerJoin(user, eq(user.id, grants.userId))
		.where(
			and(
				eq(grants.action, "access.manage"),
				active(grants),
				sql`${grants.id} not in (${sql.join(
					ids.map((id) => sql`${id}::uuid`),
					sql`,`,
				)})`,
				isNull(user.closedAt),
				eq(user.emailVerified, true),
				eq(user.twoFactorEnabled, true),
			),
		)
		.limit(1);
	ensure(
		other,
		"This is the last superuser. Make somebody else superuser first. They have to have signed in with an authenticator.",
	);
	ensure(
		!ending.some((grant) => grant.userId === actor.userId),
		"Another superuser has to end your own superuser right.",
	);
}
