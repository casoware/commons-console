import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { change, defaults, many, subject } from "./model";

const person = z.string().min(1).max(128);
/** Without a person, the settings of the one who is signed in. */
export const readPersonal = createServerFn({ method: "POST" })
	.validator(z.strictObject({ userId: person.optional() }))
	.handler(async ({ data }) => {
		const { read } = await import("./request.server");
		return read((s, db, a) => s.readSettings(db, a, data));
	});
export const savePersonal = createServerFn({ method: "POST" })
	.validator(z.strictObject({ who: subject, change }))
	.handler(async ({ data }) => {
		const { save } = await import("./request.server");
		return save((s, db, a) => s.saveSettings(db, a, data.who, data.change));
	});
export const saveForMany = createServerFn({ method: "POST" })
	.validator(many)
	.handler(async ({ data }) => {
		const { save } = await import("./request.server");
		return save((s, db, a) => s.saveMany(db, a, data));
	});
export const readNoticeDefaults = createServerFn({ method: "POST" }).handler(
	async () => {
		const { read } = await import("./request.server");
		return read((s, db, a) => s.readDefaults(db, a));
	},
);
export const saveNoticeDefaults = createServerFn({ method: "POST" })
	.validator(defaults)
	.handler(async ({ data }) => {
		const { save } = await import("./request.server");
		return save((s, db, a) => s.saveDefaults(db, a, data));
	});
export const readMailboxPeople = createServerFn({ method: "POST" })
	.validator(z.strictObject({ mailboxId: z.uuid() }))
	.handler(async ({ data }) => {
		const { read } = await import("./request.server");
		return read((s, db, a) => s.mailboxPeople(db, a, data.mailboxId));
	});
export const readEndings = createServerFn({ method: "POST" })
	.validator(z.strictObject({ userIds: z.array(person).min(1).max(500) }))
	.handler(async ({ data }) => {
		const { read } = await import("./request.server");
		return read((s, db, a) => s.readSigning(db, a, data.userIds));
	});
export const readInboxStart = createServerFn({ method: "POST" }).handler(
	async () => {
		const { read } = await import("./request.server");
		return read((s, db, a) => s.inboxStart(db, a));
	},
);
