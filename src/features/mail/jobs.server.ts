import { and, eq, isNotNull } from "drizzle-orm";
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
			userId: z.string().min(1),
			officeId: z.uuid().optional(),
		}),
		async handler({ mailboxId, ...actor }, context) {
			try {
				await syncBox(
					db,
					actor,
					mailboxId,
					context?.signal ?? AbortSignal.timeout(230000),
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
				const configured = await db
					.select({
						mailboxId: mailboxes.id,
						actorId: mailboxes.actorId,
						officeId: mailboxes.officeId,
					})
					.from(mailboxes)
					.where(
						and(eq(mailboxes.autoSync, true), isNotNull(mailboxes.actorId)),
					);
				for (const box of configured)
					if (box.actorId)
						await sendJob("mail.sync", {
							mailboxId: box.mailboxId,
							userId: box.actorId,
							officeId: box.officeId ?? undefined,
						});
				return {};
			} catch {
				throw new Error("Mail scheduler unavailable");
			}
		},
	}),
};
