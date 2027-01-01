import { and, desc, eq, inArray, lt, ne, or, sql } from "drizzle-orm";
import { mailQuarantine as held, mailboxes, mailCursors } from "#/db/schema";
import type { Actor } from "../access/access.server";
import type { Reason } from "./health";
import { check, type Database, logMail, right, type Tx } from "./rights.server";

export type Folder = "inbox" | "sent";
export type Place = {
	box: string;
	folder: Folder;
	validity: string;
	uid: number;
};
// A refusal by the provider may pass, so the sync tries those again by itself.
const automaticTries = 5;
const waiting = inArray(held.state, ["waiting", "retry"]);

export async function advance(
	tx: Tx | Database,
	{ box, folder, validity, uid }: Place,
) {
	await tx
		.insert(mailCursors)
		.values({ mailboxId: box, folder, validity, lastUid: uid })
		.onConflictDoUpdate({
			target: [mailCursors.mailboxId, mailCursors.folder],
			set: {
				validity,
				lastUid: sql`case when ${mailCursors.validity}=${validity} then greatest(${mailCursors.lastUid},${uid}) else ${uid} end`,
			},
		});
}

// Records the message and moves past it in one transaction.
export async function setAside(
	database: Database,
	place: Place,
	reason: Reason,
	seen: {
		bytes: number | null;
		receivedAt: Date | null;
		sender: string | null;
		subject: string | null;
	},
) {
	const { box, folder, validity, uid } = place;
	await database.transaction(async (tx) => {
		await tx
			.select({ id: mailboxes.id })
			.from(mailboxes)
			.where(eq(mailboxes.id, box))
			.for("update");
		// After the provider renumbers a folder the same message comes back under
		// another number. Keep its one record, including an earlier dismissal.
		const same = await tx
			.select({ id: held.id })
			.from(held)
			.where(
				and(
					eq(held.mailboxId, box),
					eq(held.folder, folder),
					ne(held.validity, validity),
					inArray(held.state, ["waiting", "retry", "dismissed"]),
					sql`${held.bytes} is not distinct from ${seen.bytes}::bigint and ${held.receivedAt} is not distinct from ${seen.receivedAt?.toISOString() ?? null}::timestamptz and ${held.sender} is not distinct from ${seen.sender}::text and ${held.subject} is not distinct from ${seen.subject}::text`,
				),
			)
			.limit(1);
		if (same.length)
			await tx
				.update(held)
				.set({
					validity,
					uid,
					state: sql`case when ${held.state}='retry' then 'waiting' else ${held.state} end`,
				})
				.where(eq(held.id, same[0].id));
		else
			await tx
				.insert(held)
				.values({ mailboxId: box, folder, validity, uid, reason, ...seen })
				.onConflictDoUpdate({
					target: [held.mailboxId, held.folder, held.validity, held.uid],
					set: {
						reason,
						state: "waiting",
						attempts: sql`${held.attempts}+1`,
					},
					setWhere: waiting,
				});
		await advance(tx, place);
	});
}
const retriedByItself = and(
	eq(held.state, "waiting"),
	eq(held.reason, "unreadable"),
	lt(held.attempts, automaticTries),
);
export async function dueForRetry(
	database: Database,
	{ box, folder, validity }: Omit<Place, "uid">,
) {
	return database
		.select({ id: held.id, uid: held.uid, bytes: held.bytes })
		.from(held)
		.where(
			and(
				eq(held.mailboxId, box),
				eq(held.folder, folder),
				eq(held.validity, validity),
				or(eq(held.state, "retry"), retriedByItself),
			),
		)
		.orderBy(held.uid)
		.limit(10);
}
// Several refusals at once point to the provider and not to the messages. The
// sync then stops instead of setting a whole mailbox aside.
export async function manyRefused(database: Database, place: Place) {
	const rows = await database
		.select({ id: held.id })
		.from(held)
		.where(
			and(
				eq(held.mailboxId, place.box),
				eq(held.folder, place.folder),
				ne(held.uid, place.uid),
				retriedByItself,
			),
		)
		.limit(3);
	return rows.length === 3;
}
export async function settle(
	database: Database,
	id: string,
	result: "imported" | "gone",
) {
	await database
		.update(held)
		.set(
			result === "imported"
				? { state: "imported", resolvedAt: new Date() }
				: {
						state: "waiting",
						reason: "gone",
						attempts: sql`${held.attempts}+1`,
					},
		)
		.where(and(eq(held.id, id), waiting));
}
// Once a renumbered folder has been read to its end, a record under the old
// numbering has either been carried over or imported.
export async function retireOldNumbers(
	database: Database,
	box: string,
	folder: Folder,
	validity: string,
) {
	await database
		.update(held)
		.set({ state: "replaced", resolvedAt: new Date() })
		.where(
			and(
				eq(held.mailboxId, box),
				eq(held.folder, folder),
				ne(held.validity, validity),
				waiting,
			),
		);
}

// A mailbox administrator without read access learns that a message is waiting
// and why, but not who wrote it or what it is about.
export function listHeld(database: Database, a: Actor, box: string) {
	const view = right(a, "view", box);
	return database
		.select({
			id: held.id,
			folder: held.folder,
			bytes: held.bytes,
			receivedAt: held.receivedAt,
			sender: sql<string | null>`case when ${view} then ${held.sender} end`,
			subject: sql<string | null>`case when ${view} then ${held.subject} end`,
			reason: held.reason,
			state: held.state,
			attempts: held.attempts,
		})
		.from(held)
		.where(and(eq(held.mailboxId, box), right(a, "manage", box), waiting))
		.orderBy(desc(held.createdAt), desc(held.id))
		.limit(50);
}
export async function resolveHeld(
	tx: Tx,
	a: Actor,
	input: { mailboxId: string; itemId: string } & (
		| { kind: "retryHeld" }
		| { kind: "dismissHeld"; reason: string }
	),
) {
	const [row] = await tx
		.update(held)
		.set(
			input.kind === "retryHeld"
				? { state: "retry" }
				: {
						state: "dismissed",
						note: input.reason,
						resolvedAt: new Date(),
						resolvedBy: a.userId,
					},
		)
		.where(
			and(
				eq(held.id, input.itemId),
				eq(held.mailboxId, input.mailboxId),
				right(a, "manage", input.mailboxId),
				waiting,
			),
		)
		.returning({ id: held.id });
	check(row);
	await logMail(
		tx,
		a,
		input.kind === "retryHeld" ? "quarantine.retry" : "quarantine.dismiss",
		row.id,
		"mail_quarantine",
	);
}
