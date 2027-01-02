import { randomBytes } from "node:crypto";
import { and, eq, isNotNull, isNull, not, notExists, sql } from "drizzle-orm";
import type { db } from "#/db";
import { mailboxes as boxes } from "#/db/schema";
import { env } from "#/env";
import { canQueued } from "#/features/access/access-sql.server";
import { noticeMessageId } from "#/features/mail/bounces.server";
import { transportFor } from "#/features/mail/credentials.server";
import { deliver } from "#/features/mail/outbound.server";
import {
	type Database,
	postalAddress,
} from "#/features/properties/access.server";
import {
	contactChoices as c,
	contactIssues as issues,
	people as p,
} from "#/features/properties/schema";
import { heldText } from "../outbound/model";
import { mailName, sentBy } from "../site/name.server";
import {
	channel,
	digest,
	live,
	monitored,
	synced,
	target,
} from "./notices.server";
import {
	noticeDeliveries as d,
	notices as n,
	noticeRules as r,
} from "./schema";

export async function plan(database: Database) {
	return database.transaction(async (tx) => {
		const due = await tx
			.update(n)
			.set({ plannedAt: new Date() })
			.where(and(live, isNotNull(n.mailboxId), isNull(n.plannedAt)))
			.returning({ id: n.id });
		for (const notice of due) {
			const contacts = await tx
				.select({ personId: p.id, revision: p.revision })
				.from(p)
				.innerJoin(n, eq(n.id, notice.id))
				.where(and(target, live));
			if (contacts.length)
				await tx
					.insert(d)
					.values(
						contacts.map((contact) => ({
							...contact,
							noticeId: notice.id,
							status: "queued" as const,
							reason: "Awaiting delivery",
						})),
					)
					.onConflictDoNothing();
		}
		const waiting = "Waiting for the mailbox to sync";
		for (const [reason, ready] of [
			[waiting, not(mailboxReady(tx))],
			["Awaiting delivery", and(eq(d.reason, waiting), mailboxReady(tx))],
		] as const)
			await tx
				.update(d)
				.set({ reason })
				.where(and(eq(d.status, "queued"), ready));
		await tx
			.update(d)
			.set({
				status: "uncertain",
				updatedAt: new Date(),
				reason: "Interrupted after claim. Confirm with mailbox.",
			})
			.where(
				and(
					eq(d.status, "sending"),
					sql`${d.updatedAt}<now()-interval '10 minutes'`,
				),
			);
	});
}
// A stopped mailbox is not a decision about a recipient. Deliveries wait in the
// queue and continue by themselves once the mailbox syncs again.
const mailboxReady = (tx: Pick<Database, "select">) =>
	notExists(
		tx
			.select({ id: n.id })
			.from(n)
			.innerJoin(boxes, eq(boxes.id, n.mailboxId))
			.where(and(eq(n.id, d.noticeId), live, not(synced))),
	);
const problem = (channel: "email" | "postal") =>
	sql<boolean>`exists(select 1 from ${issues} where ${issues.personId}=${p.id} and ${issues.channel}=${channel} and ${issues.address}=${channel === "email" ? p.email : postalAddress()} and ${issues.resolvedAt} is null)`;
// Claim exactly one address. No plaintext recipient or message enters a job.
// A committed handoff is never replayed on a worker crash or ambiguous response.
async function claim(database: Database) {
	return database.transaction(async (tx) => {
		const [item] = await tx
			.select()
			.from(d)
			.where(and(eq(d.status, "queued"), mailboxReady(tx)))
			.orderBy(d.updatedAt, d.id)
			.limit(1)
			.for("update", { skipLocked: true });
		if (!item) return null;
		const mark = async (
			status: "held" | "postal" | "skipped",
			reason: string,
		) => {
			await tx
				.update(d)
				.set({ status, reason, updatedAt: new Date() })
				.where(eq(d.id, item.id));
			return { status };
		};
		const [notice] = await tx
			.select()
			.from(n)
			.where(and(eq(n.id, item.noticeId), live));
		if (!notice?.approvedBy || !notice.mailboxId)
			return mark("held", "Expired, withdrawn or superseded");
		const actor = {
			userId: notice.approvedBy,
			officeId: notice.officeId ?? undefined,
		};
		const [box] = await tx
			.select({ address: boxes.address })
			.from(boxes)
			.where(
				and(
					monitored(actor, notice.mailboxId),
					canQueued(actor, "announcements.publish"),
					canQueued(actor, "announcements.send"),
				),
			);
		if (!box)
			return mark("held", "The person who approved this may no longer send it");
		const [contact] = await tx
			.select({
				email: p.email,
				address: postalAddress(),
				consent: c.emailNotice,
				news: c.optionalNews,
				postal: c.postal,
				bounced: problem("email"),
				returned: problem("postal"),
				canPost: sql<boolean>`${r.postal} and ${channel("Postal mail")}`,
				canEmail: sql<boolean>`${r.email} and ${channel("Email")}`,
			})
			.from(p)
			.innerJoin(n, eq(n.id, item.noticeId))
			.innerJoin(r, eq(n.ruleId, r.id))
			.leftJoin(
				c,
				sql`${c.personId}=${p.id} and ${c.revision}=${p.revision} and ${c.id}=(select max(cc.id) from contact_choice cc where cc.person_id=${p.id})`,
			)
			.where(
				and(
					eq(p.id, item.personId),
					eq(p.revision, item.revision),
					target,
					live,
				),
			);
		if (!contact)
			return mark("held", "Recipient, address or publication changed");
		const news = notice.kind === "news";
		if (news && !contact.news) return mark("skipped", "Chose no email");
		if (
			!contact.email ||
			!contact.canEmail ||
			contact.bounced ||
			(!news && (!contact.consent || contact.postal))
		) {
			if (!news && contact.canPost && contact.address && !contact.returned)
				return mark("postal", "Prepare individual letter");
			return mark(
				"held",
				news || contact.canPost
					? "No permitted delivery channel or usable address"
					: "Not by email, and the rule or Settings do not allow post",
			);
		}
		const token = news ? randomBytes(32).toString("base64url") : null;
		const body = [
			notice.body,
			sentBy(await mailName(tx), "its communication to you goes by email"),
			...(token
				? [
						`Stop all email from the association: ${new URL("/unsubscribe", env.APP_BASE_URL)}#${token}`,
					]
				: ["You can change this in your account under Notices."]),
		].join("\n\n");
		await tx
			.update(d)
			.set({
				status: "sending",
				reason: "Claimed",
				attempts: item.attempts + 1,
				updatedAt: new Date(),
				unsubscribeDigest: token ? digest(token) : null,
			})
			.where(eq(d.id, item.id));
		return {
			status: "sending",
			id: item.id,
			mailbox: notice.mailboxId,
			message: {
				sender: box.address,
				recipients: [contact.email],
				subject: notice.title,
				body,
				cc: [],
				references: [],
				headerId: noticeMessageId(item.id, item.attempts + 1, box.address),
			},
		};
	});
}
export async function dispatch(database: typeof db, sender = deliver) {
	const item = await claim(database);
	if (!item || !("message" in item)) return item?.status;
	let status: "failed" | "sent" | "uncertain" | "restricted" = "failed";
	try {
		const credentials = await transportFor(database, item.mailbox);
		status = "uncertain";
		const result = await sender(credentials, item.message, [], {
			kind: "announcement",
			ref: item.id,
			database,
		});
		if (result.outcome === "sent" && result.accepted === 1) status = "sent";
		else if (result.outcome === "failed" || result.outcome === "restricted")
			status = result.outcome;
	} catch {
		// Transport details are sensitive. Only record the safe outcome.
	}
	await database
		.update(d)
		.set({
			status,
			reason: {
				sent: "Accepted by mail server",
				failed: "Delivery failed",
				uncertain: "Verify with mailbox before taking action",
				restricted: heldText,
			}[status],
			updatedAt: new Date(),
		})
		.where(and(eq(d.id, item.id), eq(d.status, "sending")));
	return status;
}
