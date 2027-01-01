import { createServerFn } from "@tanstack/react-start";
import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { beat, draft, lookup, operation, profile, setupAction } from "./input";

export const readInbox = createServerFn({ method: "POST" })
	.validator(lookup)
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { request } = await import("./request.server");
		return request(getRequestHeaders(), (m, db, a) => m.inbox(db, a, data));
	});
export const saveMail = createServerFn({ method: "POST" })
	.validator(draft)
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		return request(getRequestHeaders(), (m, db, a) => m.saveDraft(db, a, data));
	});
export const updateInbox = createServerFn({ method: "POST" })
	.validator(operation)
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		return request(getRequestHeaders(), (m, db, a) => m.act(db, a, data));
	});
export const visitThread = createServerFn({ method: "POST" })
	.validator(beat)
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { request } = await import("./request.server");
		return request(getRequestHeaders(), (m, db, a) => m.visit(db, a, data));
	});
export const readMailProfile = createServerFn({ method: "GET" }).handler(
	async () => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { request } = await import("./request.server");
		return request(getRequestHeaders(), (m, db, a) => m.readProfile(db, a));
	},
);
export const saveMailProfile = createServerFn({ method: "POST" })
	.validator(profile)
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		return request(getRequestHeaders(), (m, db, a) =>
			m.saveProfile(db, a, data),
		);
	});
// Carries a password in one direction only. Nothing returned contains it.
export const mailboxSetup = createServerFn({ method: "POST" })
	.validator(setupAction)
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { request } = await import("./request.server");
		return request(getRequestHeaders(), async (m, db, a) => {
			if (data.kind === "read")
				return { current: await m.readSetup(db, a, data.mailboxId) };
			return data.kind === "test"
				? { test: await m.testSetup(db, a, data.setup) }
				: { save: await m.saveSetup(db, a, data.setup) };
		});
	});
