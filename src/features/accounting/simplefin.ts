import { z } from "zod";

export const feedAction = z.discriminatedUnion("operation", [
	z.strictObject({
		operation: z.literal("connect"),
		setup: z.string().trim().min(1).max(4096),
		startedOn: z.iso.date(),
		connectionId: z.uuid().nullable(),
	}),
	z.strictObject({
		operation: z.literal("map"),
		connectionId: z.uuid(),
		mapped: z.record(z.uuid(), z.uuid()),
		daily: z.boolean(),
	}),
	z.strictObject({ operation: z.literal("sync"), connectionId: z.uuid() }),
	z.strictObject({
		operation: z.literal("disconnect"),
		connectionId: z.uuid(),
	}),
]);
export type FeedAction = z.infer<typeof feedAction>;
