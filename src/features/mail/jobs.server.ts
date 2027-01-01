import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "#/db";
import { mailboxes } from "#/db/schema";
import { defineJob } from "#/integrations/jobs/types";
import { syncBox } from "./inbound.server";
import { flagInterrupted, processDelivery } from "./outbound.server";

const queue = {
	deleteAfterSeconds: 86400,
	expireInSeconds: 240,
	retryDelay: 30,
	retryLimit: 0,
};
export const mailJobs = {
	"mail.deliver": defineJob({
		queue,
		payload: z.strictObject({ attemptId: z.uuid() }),
		async handler({ attemptId }, context) {
			try {
				await processDelivery(
					db,
					attemptId,
					context?.signal ?? AbortSignal.timeout(230000),
				);
				return {};
			} catch {
				throw new Error("Mail delivery interrupted");
			}
		},
	}),
	"mail.sync": defineJob({
		queue,
		payload: z.strictObject({
			mailboxId: z.uuid(),
			// Present only when a person asked for this pass.
			userId: z.string().min(1).optional(),
			officeId: z.uuid().optional(),
		}),
		async handler({ mailboxId, userId, officeId }, context) {
			try {
				await syncBox(
					db,
					mailboxId,
					context?.signal ?? AbortSignal.timeout(230000),
					{ by: userId ? { userId, officeId } : undefined },
				);
				return {};
			} catch {
				throw new Error("Mail synchronization interrupted");
			}
		},
	}),
	"mail.poll": defineJob({
		queue,
		payload: z.strictObject({}),
		async handler() {
			try {
				await flagInterrupted(db);
				const { sendJob } = await import("#/integrations/jobs/client.server");
				const scheduled = await db
					.select({ mailboxId: mailboxes.id })
					.from(mailboxes)
					.where(eq(mailboxes.autoSync, true));
				for (const box of scheduled) await sendJob("mail.sync", box);
				return {};
			} catch {
				throw new Error("Mail scheduler unavailable");
			}
		},
	}),
};
