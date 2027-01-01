import { and, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { mailPeople, user } from "#/db/schema";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { type Actor, verified } from "../access/access-sql.server";
import type { profile } from "./input";
import { mayUse } from "./people.server";
import { check, type Database } from "./rights.server";

// The signature belongs to the person, whichever office they act for right now.
const works = sql<boolean>`exists(select 1 from mailbox b where ${mayUse(sql`"user"."id"`, sql`b.id`)})`;
// The account of this request and no other.
const self = (a: Actor) => and(eq(user.id, a.userId), verified(a));

/** Of the actor alone. Null for somebody without a shared mailbox. */
export async function readProfile(database: Database, a: Actor) {
	const [row] = await database
		.select({
			works,
			name: user.name,
			signature: mailPeople.signature,
			notifyNew: mailPeople.notifyNew,
			notifyAssigned: mailPeople.notifyAssigned,
			notifyFollowed: mailPeople.notifyFollowed,
		})
		.from(user)
		.leftJoin(mailPeople, eq(mailPeople.userId, user.id))
		.where(self(a));
	if (!row?.works) return null;
	return {
		name: row.name,
		signature: row.signature ?? "",
		notifyNew: row.notifyNew ?? true,
		notifyAssigned: row.notifyAssigned ?? true,
		notifyFollowed: row.notifyFollowed ?? true,
	};
}
// There is no way to name another person here, so nobody signs for anybody else.
export async function saveProfile(
	database: Database,
	a: Actor,
	input: z.output<typeof profile>,
) {
	await database.transaction(async (tx) => {
		const [row] = await tx.select({ works }).from(user).where(self(a));
		check(row?.works);
		const values = { ...input, updatedAt: new Date() };
		await tx
			.insert(mailPeople)
			.values({ userId: a.userId, ...values })
			.onConflictDoUpdate({ target: mailPeople.userId, set: values });
		await appendAuditEvent(tx, {
			actor: createAuditActor("user", a.userId),
			subject: createAuditSubject("user", a.userId),
			action: "mail.profile",
		});
	});
}
