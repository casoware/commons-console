import { createHash, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { user } from "#/db/schema";
import { env } from "#/env";
import { wants } from "#/features/notifications/choices.server";
import type { HeldKind } from "#/features/outbound/model";
import { mailName, sentBy } from "#/features/site/name.server";
import type { Database } from "#/features/site/site.server";
import { defineJob } from "#/integrations/jobs/types";
import { pathOf } from "../references/kinds";
import { referenceFor } from "../references/references.server";
import { reviewers } from "./routing.server";
import {
	formAlerts as alerts,
	formNotices as notices,
	submissions,
} from "./schema";
import { recorded, submissionTitle } from "./visibility.server";
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type Queue = (
	tx: Tx,
	submissionId: string,
	version: number,
) => Promise<void>;
export const notify: Queue = async (tx, submissionId, version) => {
	const [row] = await tx
		.insert(notices)
		.values({ submissionId, version })
		.returning({ id: notices.id });
	const { sendJobInTransaction } = await import(
		"#/integrations/jobs/client.server"
	);
	await sendJobInTransaction(tx, "forms.notify", { id: row.id });
};
/** Tells the reviewers whom the form names that a submission arrived. */
export const alertReviewers = async (
	tx: Tx,
	submissionId: string,
	userIds: string[],
) => {
	const rows = await tx
		.insert(alerts)
		.values(userIds.map((userId) => ({ submissionId, userId })))
		// Somebody who was told once is not told again after it moved.
		.onConflictDoNothing()
		.returning({ id: alerts.id });
	const { sendJobInTransaction } = await import(
		"#/integrations/jobs/client.server"
	);
	for (const { id } of rows)
		await sendJobInTransaction(tx, "forms.notify", { id, reviewer: true });
};
export type Alert = typeof alertReviewers;
export function digest(token: string) {
	return createHash("sha256").update(token).digest("hex");
}
async function deliver(
	address: string,
	text: string,
	from: { ref: string; database: Database },
	{ subject, kind }: { subject: string; kind: HeldKind },
) {
	const { getApplicationEmail } = await import("#/lib/email.server");
	const { outcome } = await getApplicationEmail().sendEmail(
		{
			to: [{ address }],
			subject,
			text,
		},
		{ kind, ...from },
	);
	return outcome === "held" ? outcome : outcome === "accepted";
}
export async function deliverNotice(db: Database, id: string, send = deliver) {
	// Claim before SMTP. Transport loss after acceptance is ambiguous.
	const [claim] = await db
		.update(notices)
		.set({ state: "sending", attemptedAt: sql`statement_timestamp()` })
		.where(and(eq(notices.id, id), eq(notices.state, "pending")))
		.returning({ submissionId: notices.submissionId });
	if (!claim) return { skipped: true };
	const [row] = await db
		.select({
			email: submissions.receiptEmail,
			userId: submissions.userId,
			status: submissions.status,
			recorded,
		})
		.from(submissions)
		.innerJoin(notices, eq(submissions.id, notices.submissionId))
		.where(
			and(
				eq(notices.id, id),
				eq(notices.version, submissions.version),
				sql`(${submissions.userId} is null or exists (
 select 1 from ${user} where ${user.id}=${submissions.userId} and ${user.emailVerified} and ${user.email}=${submissions.receiptEmail}))`,
			),
		);
	if (!row?.email) {
		await db
			.update(notices)
			.set({ state: "superseded" })
			.where(eq(notices.id, id));
		return { skipped: true };
	}
	const reference = await referenceFor(db, claim.submissionId);
	const link = new URL(
		row.userId ? pathOf(reference) : "/follow-up",
		env.APP_BASE_URL,
	);
	if (!row.userId) {
		const token = randomBytes(32).toString("hex");
		await db
			.update(notices)
			.set({
				followupDigest: digest(token),
				expiresAt: sql`statement_timestamp()+interval '24 hours'`,
			})
			.where(eq(notices.id, id));
		link.hash = token;
	}
	const name = await mailName(db);
	const text = [
		`Reference ${reference}`,
		`Status · ${row.status}`,
		row.userId
			? "Sign in to review your submission."
			: "This private link expires in 24 hours. Do not forward it.",
		link.href,
		sentBy(
			name,
			row.recorded
				? "this address was given for the closing of a home"
				: "you gave this address with a form",
		),
	].join("\n\n");
	let accepted: Awaited<ReturnType<typeof deliver>> = false;
	try {
		accepted = await send(
			row.email,
			text,
			{ ref: id, database: db },
			{
				subject: row.recorded
					? `Closing of a home at ${name}`
					: `Your submission to ${name}`,
				kind: "form.receipt",
			},
		);
	} catch {}
	if (accepted === "held") {
		// Nobody has the private link. A release makes a new one.
		await db
			.update(notices)
			.set({ state: "restricted", followupDigest: null, expiresAt: null })
			.where(eq(notices.id, id));
		return { held: true };
	}
	await db
		.update(notices)
		.set({ state: accepted ? "accepted" : "uncertain" })
		.where(eq(notices.id, id));
	return { accepted };
}
/** The right to review may have ended since the form was written. */
export async function deliverAlert(db: Database, id: string, send = deliver) {
	const settle = (state: (typeof alerts.$inferSelect)["state"]) =>
		db.update(alerts).set({ state }).where(eq(alerts.id, id));
	const [claim] = await db
		.update(alerts)
		.set({ state: "sending", attemptedAt: sql`statement_timestamp()` })
		.where(and(eq(alerts.id, id), eq(alerts.state, "pending")))
		.returning({
			submissionId: alerts.submissionId,
			userId: alerts.userId,
		});
	if (!claim) return { skipped: true };
	const [row] = await db
		.select({
			title: submissionTitle,
			reviewerId: submissions.reviewerId,
			mailboxId: submissions.mailboxId,
			routeOfficeId: submissions.routeOfficeId,
			routeEveryone: submissions.routeEveryone,
		})
		.from(submissions)
		.where(eq(submissions.id, claim.submissionId));
	const [reader] = row ? await reviewers(db, row, claim.userId) : [];
	// The latest choice counts, also for what was queued before it.
	const [told] = await db
		.select({ email: wants(sql`"user"."id"`, "forms.review", "email") })
		.from(user)
		.where(eq(user.id, claim.userId));
	if (!reader || !told?.email) {
		await settle("skipped");
		return { skipped: true };
	}
	const name = await mailName(db);
	const reference = await referenceFor(db, claim.submissionId);
	const text = [
		`A submission of “${row.title}” arrived.`,
		`Reference ${reference}`,
		"Sign in to review it.",
		new URL(pathOf(reference), env.APP_BASE_URL).href,
		sentBy(name, "you review the submissions of this form"),
	].join("\n\n");
	let accepted: Awaited<ReturnType<typeof deliver>> = false;
	try {
		accepted = await send(
			reader.email,
			text,
			{ ref: id, database: db },
			{ subject: `Form submission to review at ${name}`, kind: "form.review" },
		);
	} catch {}
	await settle(
		accepted === "held" ? "restricted" : accepted ? "accepted" : "uncertain",
	);
	return accepted === "held" ? { held: true } : { accepted };
}
export const formNotice = defineJob({
	payload: z.strictObject({
		id: z.uuid(),
		reviewer: z.literal(true).optional(),
	}),
	queue: {
		deleteAfterSeconds: 86400,
		expireInSeconds: 120,
		retryDelay: 10,
		retryLimit: 0,
	},
	async handler({ id, reviewer }) {
		const { db } = await import("#/db");
		return reviewer ? deliverAlert(db, id) : deliverNotice(db, id);
	},
});
