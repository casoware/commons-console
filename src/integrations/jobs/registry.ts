import type { PgBoss } from "pg-boss";
import type { z } from "zod";
import { accessReview } from "../../features/access/review.server";
import { accountEmail } from "../../features/account/mail.server";
import { bankMatch, feedSync } from "../../features/accounting/feed-job.server";
import { fiscalYears } from "../../features/accounting/fiscal.server";
import { billingSend } from "../../features/billing/jobs.server";
import { communicationJobs } from "../../features/communications/jobs.server";
import { documentExpiry } from "../../features/documents/expiry.server";
import { formNotice } from "../../features/forms/notice.server";
import { mailJobs } from "../../features/mail/jobs.server";
import {
	billingSchedule,
	paymentEvent,
} from "../../features/payments/jobs.server";
import { homeRequests } from "../../features/properties/requests.server";
import { protectionPrune } from "../../features/protection/jobs.server";
import { vendorReminder } from "../../features/vendors/reminders.server";
import { referenceTransferJobs } from "../../lib/import-export.server";

import { referenceNotificationJobs } from "../../lib/notifications.server";
import { referenceStripeJobs } from "../../lib/stripe.server";
import { referenceWebhookJobs } from "../../lib/webhooks.server";
import { handleStarterEcho, starterEchoPayload } from "./tasks/starter-echo";
import { defineJob } from "./types";

export const jobRegistry = {
	"account.email": accountEmail,
	"payments.event": paymentEvent,
	"billing.schedule": billingSchedule,
	"billing.send": billingSend,
	...communicationJobs,
	"forms.notify": formNotice,
	...mailJobs,
	"bank.refresh": feedSync,
	"bank.match": bankMatch,
	"fiscal.years": fiscalYears,
	"documents.expiry": documentExpiry,
	"vendors.remind": vendorReminder,
	"access.review": accessReview,
	"homes.requests": homeRequests,
	"protection.prune": protectionPrune,
	...referenceStripeJobs,

	...referenceTransferJobs,
	...referenceWebhookJobs,
	...referenceNotificationJobs,
	"starter.echo": defineJob({
		payload: starterEchoPayload,
		queue: {
			deleteAfterSeconds: 86_400,
			expireInSeconds: 60,
			retryDelay: 1,
			retryLimit: 0,
		},
		handler: handleStarterEcho,
	}),
} as const;

export type JobName = keyof typeof jobRegistry;
export type JobPayload<TName extends JobName> = z.input<
	(typeof jobRegistry)[TName]["payload"]
>;

export function parseJobPayload<TName extends JobName>(
	name: TName,
	payload: unknown,
) {
	return jobRegistry[name].payload.parse(payload) as Parameters<
		(typeof jobRegistry)[TName]["handler"]
	>[0];
}

// Other registered jobs are consumed only by the standalone integration fixtures.
export const applicationQueues = [
	"account.email",
	"payments.event",
	"billing.schedule",
	"billing.send",
	"calendar.remind",
	"notices.poll",
	"mailings.schedule",
	"forms.notify",
	"mail.poll",
	"mail.sync",
	"mail.deliver",
	"bank.refresh",
	"bank.match",
	"fiscal.years",
	"documents.expiry",
	"vendors.remind",
	"access.review",
	"homes.requests",
	"protection.prune",
	"notifications.deliver",
] as const satisfies readonly JobName[];

export type ApplicationQueue = (typeof applicationQueues)[number];

// Register only application queues. pg-boss coordinates multiple replicas.
type ScheduledJob = {
	[K in ApplicationQueue]: {
		name: K;
		cron: string;
		payload: JobPayload<K>;
	};
}[(typeof applicationQueues)[number]];
export const applicationSchedules: readonly ScheduledJob[] = [
	{ name: "billing.schedule", cron: "12 * * * *", payload: {} },
	{ name: "calendar.remind", cron: "* * * * *", payload: {} },
	{ name: "notices.poll", cron: "* * * * *", payload: {} },
	{ name: "mailings.schedule", cron: "27 * * * *", payload: {} },
	{ name: "mail.poll", cron: "*/5 * * * *", payload: {} },
	{ name: "bank.refresh", cron: "15 10 * * *", payload: {} },
	{ name: "bank.match", cron: "* * * * *", payload: {} },
	{ name: "fiscal.years", cron: "20 9 * * *", payload: {} },
	{ name: "documents.expiry", cron: "0 * * * *", payload: {} },
	{ name: "vendors.remind", cron: "0 * * * *", payload: {} },
	{ name: "access.review", cron: "5 * * * *", payload: {} },
	{ name: "homes.requests", cron: "*/10 * * * *", payload: {} },
	{ name: "protection.prune", cron: "40 * * * *", payload: {} },
];
export async function scheduleApplicationJobs(worker: PgBoss) {
	try {
		for (const { name, cron, payload } of applicationSchedules) {
			await worker.schedule(name, cron, parseJobPayload(name, payload), {
				tz: "UTC",
			});
		}
	} catch {
		await worker.stop({ graceful: true, timeout: 10000 });
		throw new Error("Could not schedule application jobs");
	}
}
