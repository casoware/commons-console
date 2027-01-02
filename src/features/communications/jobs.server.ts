import { z } from "zod";
import { defineJob } from "#/integrations/jobs/types";
import { reminders } from "../meetings/reminders.server";
import { dispatch, plan } from "./delivery.server";
import { runMailings } from "./mailings.server";

export const communicationJobs = {
	"calendar.remind": defineJob({
		payload: z.strictObject({}),
		queue: {
			expireInSeconds: 90,
			deleteAfterSeconds: 86400,
			retryDelay: 30,
			retryLimit: 1,
		},
		async handler() {
			try {
				const { db } = await import("#/db");
				await reminders(db);
				return {};
			} catch {
				throw new Error("Calendar unavailable");
			}
		},
	}),
	"mailings.schedule": defineJob({
		payload: z.strictObject({}),
		queue: {
			expireInSeconds: 600,
			deleteAfterSeconds: 86400,
			retryDelay: 60,
			retryLimit: 1,
		},
		async handler() {
			try {
				const { db } = await import("#/db");
				await runMailings(db);
				return {};
			} catch {
				throw new Error("Mailings unavailable");
			}
		},
	}),
	"notices.poll": defineJob({
		payload: z.strictObject({}),
		queue: {
			expireInSeconds: 240,
			deleteAfterSeconds: 86400,
			retryDelay: 30,
			retryLimit: 0,
		},
		async handler(_, context) {
			try {
				const { db } = await import("#/db");
				await plan(db);
				const until = Date.now() + 100000;
				while (
					Date.now() < until &&
					!context?.signal.aborted &&
					(await dispatch(db))
				) {}
				return {};
			} catch {
				throw new Error("Announcement queue unavailable");
			}
		},
	}),
};
