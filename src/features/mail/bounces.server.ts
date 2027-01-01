import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { ParsedMail, Attachment as Part } from "mailparser";
import {
	mailAttempts as attempts,
	contactIssues as issues,
	mailMessages as messages,
	noticeDeliveries,
	notices,
	people,
} from "#/db/schema";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { today } from "../properties/access.server";
import type { Tx } from "./rights.server";

export type BounceReport = {
	originals: string[];
	failed: { addresses: string[]; status: string }[];
	// How many recipients the report gives any result for.
	results: number;
};
const ids = (text: string) =>
	[...text.matchAll(/<[^<>\s\p{Cc}]{1,500}>/gu)].map((m) => m[0]);

// Reads a delivery report (RFC 3464). A delay or a success is not a failure.
export function readReport(
	parsed: ParsedMail,
	statusParts: Part[],
): BounceReport | null {
	const failed: BounceReport["failed"] = [];
	let results = 0;
	for (const part of statusParts)
		for (const block of part.content
			.toString("utf8", 0, 262144)
			.replace(/\r\n/g, "\n")
			.replace(/\n[ \t]+/g, " ")
			.split(/\n\s*\n/)
			.slice(0, 200)) {
			const value = (name: string) =>
				block.match(new RegExp(`^${name}:\\s*(.*)$`, "im"))?.[1].trim() ?? "";
			const addresses = ["Original-Recipient", "Final-Recipient"]
				.map((name) =>
					value(name)
						.replace(/^[^;]*;/, "")
						.replace(/[<>\s]/g, "")
						.toLowerCase(),
				)
				.filter((s) => s.includes("@") && s.length <= 320);
			if (addresses.length && value("Action")) results++;
			if (addresses.length && /^failed\b/i.test(value("Action")))
				failed.push({
					addresses,
					status: value("Status").match(/^\d\.\d{1,3}\.\d{1,3}/)?.[0] ?? "",
				});
		}
	const named = parsed.headers?.get("x-failed-recipients");
	if (!failed.length && typeof named === "string")
		for (const address of named
			.toLowerCase()
			.split(/[,\s]+/)
			.slice(0, 50))
			if (address.includes("@"))
				failed.push({ addresses: [address], status: "" });
	if (!failed.length && !statusParts.length) return null;
	const originals = [
		...parsed.attachments
			.filter((a) =>
				/^(message\/rfc822|text\/rfc822-headers)/.test(a.contentType),
			)
			.flatMap((a) =>
				ids(
					a.content
						.toString("latin1", 0, 131072)
						.match(/^message-id:\s*(.*)$/im)?.[1] ?? "",
				),
			),
		...ids(parsed.inReplyTo ?? ""),
		...[parsed.references ?? []].flat().flatMap(ids),
	];
	return { originals: [...new Set(originals)].slice(0, 20), failed, results };
}

// The address itself does not work. A full mailbox, a size limit or a content
// policy is a failed delivery but says nothing about the address.
const badAddress = (status: string) =>
	/^5\.(0\.0|1\.\d+|2\.[01]|4\.4)$/.test(status);

// Announcements put the delivery and its attempt in the message identifier.
export const noticeMessageId = (id: string, attempt: number, address: string) =>
	`<${id}.${attempt}@${address.split("@")[1]}>`;
const noticeId = /^<([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.(\d{1,6})@/;

// Only a report that quotes the identifier of a message sent from this mailbox,
// and names one of its recipients, changes anything.
export async function recordBounce(
	tx: Tx,
	mailboxId: string,
	{ originals, failed }: BounceReport,
) {
	for (const original of originals) {
		const [message] = await tx
			.select()
			.from(messages)
			.where(
				and(
					eq(messages.mailboxId, mailboxId),
					eq(messages.headerId, original),
					sql`${messages.actorId} is not null`,
					inArray(messages.status, ["sending", "sent", "partial", "uncertain"]),
				),
			)
			.limit(1)
			.for("update");
		if (message) {
			const recipients = [...message.recipients, ...message.cc, ...message.bcc];
			const hits = failed.flatMap(({ addresses, status }) => {
				const address =
					addresses.find((a) => recipients.includes(a)) ??
					(recipients.length === 1 ? recipients[0] : undefined);
				return address ? [{ address, status }] : [];
			});
			if (!hits.length) continue;
			await tx
				.update(messages)
				.set({
					bounced: [
						...new Set([...message.bounced, ...hits.map((h) => h.address)]),
					],
				})
				.where(eq(messages.id, message.id));
			const [attempt] = await tx
				.select()
				.from(attempts)
				.where(eq(attempts.messageId, message.id))
				.orderBy(desc(attempts.createdAt))
				.limit(1);
			if (attempt?.outcome === "sent")
				await tx
					.update(attempts)
					.set({ outcome: "bounced", changedAt: new Date() })
					.where(eq(attempts.id, attempt.id));
			for (const { address, status } of hits)
				if (badAddress(status) && message.actorId)
					await flagContact(tx, {
						address,
						since: attempt?.createdAt ?? message.receivedAt,
						createdBy: message.actorId,
					});
			continue;
		}
		const [, id, attempt] = original.match(noticeId) ?? [];
		if (!id) continue;
		const [delivery] = await tx
			.select({
				id: noticeDeliveries.id,
				personId: noticeDeliveries.personId,
				revision: noticeDeliveries.revision,
				at: noticeDeliveries.updatedAt,
				approvedBy: notices.approvedBy,
			})
			.from(noticeDeliveries)
			.innerJoin(notices, eq(notices.id, noticeDeliveries.noticeId))
			.where(
				and(
					eq(noticeDeliveries.id, id),
					eq(noticeDeliveries.attempts, Number(attempt)),
					eq(notices.mailboxId, mailboxId),
					inArray(noticeDeliveries.status, ["sending", "sent", "uncertain"]),
				),
			)
			.for("update", { of: noticeDeliveries });
		if (!delivery) continue;
		await tx
			.update(noticeDeliveries)
			.set({
				status: "failed",
				reason: "Returned by the recipient's mail server",
				updatedAt: new Date(),
			})
			.where(eq(noticeDeliveries.id, id));
		if (delivery.approvedBy && failed.some((f) => badAddress(f.status)))
			await flagContact(tx, {
				personId: delivery.personId,
				revision: delivery.revision,
				since: delivery.at,
				createdBy: delivery.approvedBy,
			});
	}
}

// Same record an officer makes with "Bounced email" on a person, credited to
// whoever sent the message. An issue resolved after the send stays resolved.
async function flagContact(
	tx: Tx,
	to: { since: Date; createdBy: string } & (
		| { address: string }
		| { personId: string; revision: number }
	),
) {
	const found = await tx
		.select({ id: people.id, email: people.email })
		.from(people)
		.where(
			and(
				"address" in to
					? sql`lower(${people.email})=${to.address}`
					: and(eq(people.id, to.personId), eq(people.revision, to.revision)),
				sql`not exists(select 1 from ${issues} where ${issues.personId}=${people.id} and ${issues.channel}='email' and ${issues.address}=${people.email} and (${issues.resolvedAt} is null or ${issues.resolvedAt}>${to.since.toISOString()}::timestamptz))`,
			),
		);
	for (const person of found) {
		if (!person.email) continue;
		const [issue] = await tx
			.insert(issues)
			.values({
				personId: person.id,
				channel: "email",
				address: person.email,
				occurredOn: today,
				createdBy: to.createdBy,
			})
			.returning({ id: issues.id });
		await appendAuditEvent(tx, {
			actor: createAuditActor("system"),
			action: "mail.bounce.contact",
			subject: createAuditSubject("contact_issue", issue.id),
		});
	}
}
