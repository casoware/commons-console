import { createHash, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { user } from "#/db/schema";
import { env } from "#/env";
import type { Database } from "#/features/site/site.server";
import { defineJob } from "#/integrations/jobs/types";
import { formNotices as notices, submissions } from "./schema";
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
export function digest(token: string) {
	return createHash("sha256").update(token).digest("hex");
}
async function deliver(
	address: string,
	text: string,
	from: { ref: string; database: Database },
) {
	const { getApplicationEmail } = await import("#/lib/email.server");
	const { outcome } = await getApplicationEmail().sendEmail(
		{
			to: [{ address }],
			subject: "Commons Console submission receipt",
			text,
		},
		{ kind: "form.receipt", ...from },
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
	const link = new URL(
		row.userId ? "/app/forms" : "/follow-up",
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
	const text = [
		`Reference ${claim.submissionId}`,
		`Status · ${row.status}`,
		row.userId
			? "Sign in to review your submission."
			: "This private link expires in 24 hours. Do not forward it.",
		link.href,
	].join("\n\n");
	let accepted: Awaited<ReturnType<typeof deliver>> = false;
	try {
		accepted = await send(row.email, text, { ref: id, database: db });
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
export const formNotice = defineJob({
	payload: z.strictObject({ id: z.uuid() }),
	queue: {
		deleteAfterSeconds: 86400,
		expireInSeconds: 120,
		retryDelay: 10,
		retryLimit: 0,
	},
	async handler({ id }) {
		const { db } = await import("#/db");
		return deliverNotice(db, id);
	},
});
