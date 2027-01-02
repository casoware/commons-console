import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { db } from "#/db";
import { mailboxes as boxes } from "#/db/schema";
import { env } from "#/env";
import { canQueued } from "#/features/access/access-sql.server";
import { noticeMessageId } from "#/features/mail/bounces.server";
import { transportFor } from "#/features/mail/credentials.server";
import { deliver } from "#/features/mail/outbound.server";
import { composeMail } from "#/features/mail/outgoing.server";
import { sendSmtp } from "#/features/mail/smtp.server";
import {
	type Database,
	postalAddress,
} from "#/features/properties/access.server";
import { currentChoice } from "#/features/properties/communication.server";
import {
	contactChoices as c,
	contactIssues as issues,
	people as p,
} from "#/features/properties/schema";
import { resolveEmailConfig } from "#/integrations/email/config.server";
import { getApplicationEmail, neverTaken } from "#/lib/email.server";
import type { Item } from "../outbound/gate.server";
import { heldText } from "../outbound/model";
import { mailName, sentBy } from "../site/name.server";
import { mailingFiles, stored } from "./mailings.server";
import { digest, goesBy, live, sendsFrom, target } from "./notices.server";
import {
	noticeDeliveries as d,
	mailings,
	notices as n,
	mailingRules as rules,
} from "./schema";

export async function plan(database: Database) {
	return database.transaction(async (tx) => {
		const due = await tx
			.update(n)
			.set({ plannedAt: new Date() })
			.where(
				and(live, or(goesBy("email"), goesBy("post")), isNull(n.plannedAt)),
			)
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
const problem = (channel: "email" | "postal") =>
	sql<boolean>`exists(select 1 from ${issues} where ${issues.personId}=${p.id} and ${issues.channel}=${channel} and ${issues.address}=${channel === "email" ? p.email : postalAddress()} and ${issues.resolvedAt} is null)`;
// Claim exactly one address. No plaintext recipient or message enters a job.
// A committed handoff is never replayed on a worker crash or ambiguous response.
async function claim(database: Database) {
	return database.transaction(async (tx) => {
		const [item] = await tx
			.select()
			.from(d)
			.where(eq(d.status, "queued"))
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
		if (!notice?.approvedBy)
			return mark("held", "Expired, withdrawn or superseded");
		const actor = {
			userId: notice.approvedBy,
			officeId: notice.officeId ?? undefined,
		};
		// Whoever released it still has to be somebody who may, at every message.
		// A mailing that goes out by itself needs its rule instead, which holds
		// after the person who set it has left.
		const ruled = notice.ruleRevision !== null;
		const [allowed] = await tx
			.select({
				ok: ruled
					? sql<boolean>`exists(select 1 from ${rules} where ${rules.revision}=${notice.ruleRevision})`
					: sql<boolean>`${canQueued(actor, "announcements.publish")} and ${canQueued(actor, "announcements.send")}`,
			})
			.from(sql`(values(1)) as check_access`);
		const stopped = "The person who approved this may no longer send it";
		if (!allowed.ok) return mark("held", stopped);
		const [contact] = await tx
			.select({
				email: p.email,
				address: postalAddress(),
				consent: c.emailNotice,
				news: c.optionalNews,
				postal: c.postal,
				bounced: problem("email"),
				returned: problem("postal"),
			})
			.from(p)
			.innerJoin(n, eq(n.id, item.noticeId))
			.leftJoin(c, currentChoice)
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
		// The sender picks the channels. Each person decides about email.
		const news = notice.kind === "news";
		const chose = news ? contact.news : contact.consent && !contact.postal;
		const byEmail = notice.channels.includes("email");
		if (!byEmail || !chose || !contact.email || contact.bounced) {
			// What is printed for a mailing was made with it.
			if (notice.channels.includes("post") && !ruled)
				return contact.address && !contact.returned
					? mark("postal", "To be posted")
					: mark("held", "No usable mailing address");
			return chose
				? mark("held", "No usable email address")
				: mark("skipped", "Has not chosen email");
		}
		let sender: string | undefined;
		if (notice.mailboxId) {
			const [box] = await tx
				.select({ address: boxes.address })
				.from(boxes)
				.where(sendsFrom(actor, notice.mailboxId));
			if (!box) return mark("held", stopped);
			sender = box.address;
		}
		const [attached] = ruled
			? await tx
					.select({
						key: mailings.fileKey,
						hash: mailings.fileHash,
						title: mailings.title,
					})
					.from(mailings)
					.where(eq(mailings.noticeId, notice.id))
			: [];
		const token = news ? randomBytes(32).toString("base64url") : null;
		const body = [
			notice.body,
			...(attached?.key ? ["The letter is attached as a PDF."] : []),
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
			to: contact.email,
			subject: notice.title,
			body,
			headerId: sender && noticeMessageId(item.id, item.attempts + 1, sender),
			sender,
			file: attached?.key
				? { key: attached.key, hash: attached.hash, name: attached.title }
				: null,
		};
	});
}
// Without a mailbox the message comes from the address that bills and account
// mail come from.
async function fromAssociation(
	{ to, subject, body }: Claimed,
	gate: Item,
): Promise<Status> {
	try {
		const { outcome } = await getApplicationEmail().sendEmail(
			{ to: [{ address: to }], subject, text: body },
			gate,
		);
		if (outcome === "held") return "restricted";
		if (outcome === "accepted") return "sent";
		return outcome === "rejected" ? "failed" : "uncertain";
	} catch (error) {
		return neverTaken(error) ? "failed" : "uncertain";
	}
}
// The package behind account mail takes no files. This goes to the same server,
// through the other gated sender.
async function withFile(
	{ to, subject, body, file }: Claimed,
	gate: Item,
	files: typeof mailingFiles,
): Promise<Status> {
	let status: Status = "failed";
	try {
		if (!file) return status;
		const bytes = await stored(file.key, file.hash, files);
		const { from, ...login } = resolveEmailConfig();
		const message = await composeMail(
			{ displayName: from.name ?? "" },
			{
				sender: from.address,
				recipients: [to],
				cc: [],
				subject,
				body,
				references: [],
				headerId: `<${randomUUID()}@${from.address.split("@")[1]}>`,
			},
			[
				{
					name: `${file.name.replace(/[^\p{L}\p{N} .-]+/gu, " ").trim() || "Letter"}.pdf`,
					bytes,
					type: "application/pdf",
				},
			],
		);
		status = "uncertain";
		const { outcome, accepted } = await sendSmtp(login, message, subject, gate);
		if (outcome === "sent" && accepted === 1) return "sent";
		if (outcome === "failed" || outcome === "restricted") return outcome;
	} catch {
		// Transport details are sensitive. Only record the safe outcome.
	}
	return status;
}
async function fromMailbox(
	database: typeof db,
	{ mailbox, sender, headerId, to, subject, body }: Claimed,
	gate: Item,
	send: typeof deliver,
): Promise<Status> {
	if (!mailbox || !sender || !headerId) return "failed";
	let status: Status = "failed";
	try {
		const credentials = await transportFor(database, mailbox);
		status = "uncertain";
		const { outcome, accepted } = await send(
			credentials,
			{
				sender,
				recipients: [to],
				subject,
				body,
				cc: [],
				references: [],
				headerId,
			},
			[],
			gate,
		);
		if (outcome === "sent" && accepted === 1) return "sent";
		if (outcome === "failed" || outcome === "restricted") return outcome;
	} catch {
		// Transport details are sensitive. Only record the safe outcome.
	}
	return status;
}
type Claimed = Extract<
	NonNullable<Awaited<ReturnType<typeof claim>>>,
	{ to: string }
>;
type Status = "failed" | "sent" | "uncertain" | "restricted";
export async function dispatch(
	database: typeof db,
	sender = deliver,
	files = mailingFiles,
) {
	const item = await claim(database);
	if (!item || !("to" in item)) return item?.status;
	const gate: Item = { kind: "announcement", ref: item.id, database };
	const status = item.mailbox
		? await fromMailbox(database, item, gate, sender)
		: item.file
			? await withFile(item, gate, files)
			: await fromAssociation(item, gate);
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
