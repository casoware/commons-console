import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { manualSchema, repeatSchema, reverseSchema } from "./journal";

export const getJournal = createServerFn({ method: "POST" }).handler(
	async () => {
		const { getRequestHeaders, setResponseHeader } = await import(
			"@tanstack/react-start/server"
		);
		const { requireActor } = await import("#/features/access/access.server");
		const { readJournal } = await import("./journal.server");
		setResponseHeader("Cache-Control", "private, no-store");
		try {
			return await readJournal(await requireActor(getRequestHeaders()));
		} catch {
			throw new Error("Journal unavailable");
		}
	},
);

const commandSchema = z.discriminatedUnion("action", [
	z.strictObject({ action: z.literal("post"), entry: manualSchema }),
	z.strictObject({ action: z.literal("reverse"), entry: reverseSchema }),
	z.strictObject({ action: z.literal("repeat"), entry: repeatSchema }),
]);
export type JournalCommand = z.infer<typeof commandSchema>;

export const submitJournal = createServerFn({ method: "POST" })
	.validator(commandSchema)
	.handler(async ({ data }) => {
		const { getRequestHeaders, setResponseHeader } = await import(
			"@tanstack/react-start/server"
		);
		const { requireActor } = await import("#/features/access/access.server");
		const { db } = await import("#/db");
		const { postEntry, repeatEntry } = await import("./journal.server");
		const { reverseFromJournal } = await import("./corrections.server");
		const { AccountingError } = await import("./setup.server");
		setResponseHeader("Cache-Control", "private, no-store");
		try {
			const actor = await requireActor(getRequestHeaders());
			const result = await db.transaction((tx) => {
				if (data.action === "reverse")
					return reverseFromJournal(tx, actor, data.entry);
				if (data.action === "repeat") return repeatEntry(tx, actor, data.entry);
				const { requestId, ...entry } = data.entry;
				return postEntry(tx, actor, {
					...entry,
					sourceType: "manual",
					sourceId: requestId,
				});
			});
			return { ...result, error: null };
		} catch (error) {
			return {
				id: null,
				replayed: false,
				error:
					error instanceof AccountingError
						? error.message
						: "Could not confirm this posting. Review the journal before trying again.",
			};
		}
	});
