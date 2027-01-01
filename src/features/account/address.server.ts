import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { db } from "#/db";
import { addressChanges as changes, session, user } from "#/db/schema";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import type { Actor } from "../access/access-sql.server";
import { stillHelps } from "../access/levels.server";
import { addressMail, changeMail, queueMail, tryMail } from "./mail.server";
import { cancelAddressChange, cancelPending } from "./pending.server";

type Database = typeof db;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
const digest = (token: string) =>
	createHash("sha256").update(token).digest("hex");
const open = and(
	isNull(changes.confirmedAt),
	isNull(changes.cancelledAt),
	gt(changes.expiresAt, sql`statement_timestamp()`),
);

/**
 * Send the confirmation for a new address. The caller has checked the
 * administrator, locked the account and knows that no other one uses it.
 */
export async function requestAddress(
	tx: Tx,
	a: Actor,
	account: { id: string; email: string },
	values: { email: string; reason: string },
	mail = queueMail,
) {
	const token = randomBytes(32).toString("base64url");
	await cancelAddressChange(tx, account.id);
	await tx.insert(changes).values({
		...values,
		userId: account.id,
		previous: account.email,
		tokenDigest: digest(token),
		requestedBy: a.userId,
		expiresAt: sql`statement_timestamp()+interval '24 hours'`,
	});
	await mail(addressMail(values.email, token), tx);
}

/**
 * Somebody who receives mail at the new address confirmed it. Everything is
 * checked again, because a day can have passed since the request.
 */
export async function confirmAddress(
	token: string,
	database: Database = db,
	tell = tryMail,
) {
	const wanted = and(open, eq(changes.tokenDigest, digest(token)));
	const previous = await database.transaction(async (tx) => {
		const [request] = await tx
			.select({ userId: changes.userId })
			.from(changes)
			.where(wanted);
		if (!request) return;
		// Close, move and this lock the account first. The request is read again
		// after any wait.
		const [account] = await tx
			.select({ id: user.id, email: user.email })
			.from(user)
			.where(and(eq(user.id, request.userId), isNull(user.closedAt)))
			.for("update");
		if (!account) return;
		const [change] = await tx
			.select()
			.from(changes)
			.where(and(wanted, eq(changes.previous, account.email)))
			.for("update");
		if (!change) return;
		const [requester] = await tx
			.select({ id: user.id })
			.from(user)
			.where(
				and(
					eq(user.id, change.requestedBy),
					stillHelps({ userId: change.requestedBy }, "address", account.id),
				),
			);
		if (!requester) return;
		const [taken] = await tx
			.select({ id: user.id })
			.from(user)
			.where(
				and(
					eq(sql`lower(${user.email})`, change.email),
					ne(user.id, account.id),
				),
			);
		if (taken) return;
		await tx
			.update(user)
			.set({ email: change.email, emailVerified: true, updatedAt: new Date() })
			.where(eq(user.id, account.id));
		await tx
			.update(changes)
			.set({ confirmedAt: new Date() })
			.where(eq(changes.id, change.id));
		await tx.delete(session).where(eq(session.userId, account.id));
		await cancelPending(tx, account.id, account.email, change.id);
		await appendAuditEvent(tx, {
			actor: createAuditActor("user", account.id),
			subject: createAuditSubject("user", account.id),
			action: "account.address.confirm",
			metadata: { requestedBy: change.requestedBy, change: change.id },
		});
		return account.email;
	});
	if (!previous) return false;
	await tell(changeMail(previous, "address by administrator"));
	return true;
}
