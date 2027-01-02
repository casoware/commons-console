import { createServerFn } from "@tanstack/react-start";
import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { z } from "zod";

export const getSignInState = createServerFn({ method: "GET" }).handler(
	async () => {
		const { signInState } = await import("#/lib/auth");
		return signInState(getRequestHeaders());
	},
);

export const getAccountSettings = createServerFn({ method: "GET" }).handler(
	async () => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { requireActor } = await import("../access/access.server");
		const { accountOverview } = await import("./account.server");
		const { offered } = await import("#/lib/auth");
		const overview = await accountOverview(
			await requireActor(getRequestHeaders()),
		);
		return { ...overview, providers: offered(getRequestHeaders()) };
	},
);

const code = z.string().trim().min(6).max(16);
const password = z.string().min(1).max(128);
const change = z.discriminatedUnion("action", [
	z.strictObject({ action: z.literal("sign out"), id: z.string().nullable() }),
	z.strictObject({ action: z.literal("password"), password }),
	z.strictObject({
		action: z.literal("remove method"),
		method: z.enum(["credential", "google", "facebook"]),
	}),
	z.strictObject({ action: z.literal("remove authenticator") }),
	z.strictObject({
		action: z.literal("replace authenticator"),
		proof: z.discriminatedUnion("kind", [
			z.strictObject({ kind: z.literal("authenticator"), code }),
			z.strictObject({ kind: z.literal("recovery"), code }),
		]),
	}),
	z.strictObject({ action: z.literal("finish replacement"), code }),
]);
type Result = {
	ok: boolean;
	message?: string;
	uri?: string;
	codes?: string[];
};
export const changeAccount = createServerFn({ method: "POST" })
	.validator(change)
	.handler(async ({ data }): Promise<Result> => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { requireActor } = await import("../access/access.server");
		const server = await import("./account.server");
		try {
			const headers = getRequestHeaders();
			const actor = await requireActor(headers);
			switch (data.action) {
				case "sign out":
					await server.endSessions(actor, data.id);
					break;
				case "password":
					await server.savePassword(actor, data.password);
					break;
				case "remove method":
					await server.removeMethod(actor, data.method);
					break;
				case "remove authenticator":
					await server.removeAuthenticator(actor);
					break;
				case "replace authenticator":
					return {
						ok: true,
						uri: await server.startReplacement(actor, data.proof, headers),
					};
				case "finish replacement":
					return {
						ok: true,
						codes: await server.finishReplacement(actor, data.code),
					};
			}
			return { ok: true };
		} catch (error) {
			const { refusalText } = await import("#/lib/fault.server");
			return {
				ok: false,
				message: refusalText(error, "Could not save. Refresh and try again."),
			};
		}
	});

// A code for an action that needs more than an open session. It works for a
// resident and in a browser that still has to set up an authenticator, and
// gives that session nothing except the recent confirmation.
export const sendConfirmation = createServerFn({ method: "POST" }).handler(
	async () => {
		const { sendConfirmationCode } = await import("./confirm.server");
		return sendConfirmationCode(getRequestHeaders());
	},
);
export const confirmCode = createServerFn({ method: "POST" })
	.validator(z.strictObject({ code }))
	.handler(async ({ data }) => {
		const { acceptConfirmationCode } = await import("./confirm.server");
		return acceptConfirmationCode(getRequestHeaders(), data.code);
	});

// Opened from the message to the new address, without a session.
export const confirmNewAddress = createServerFn({ method: "POST" })
	.validator(z.strictObject({ token: z.string().min(16).max(128) }))
	.handler(async ({ data }) => {
		setResponseHeader("Cache-Control", "private, no-store");
		const { gate } = await import("../protection/guard.server");
		await gate("signIn");
		const { confirmAddress } = await import("./address.server");
		return confirmAddress(data.token).catch(() => false);
	});

export const getCurrentUser = createServerFn({ method: "GET" }).handler(
	async () => {
		const { verifiedSession } = await import("#/lib/auth");
		const current = await verifiedSession(getRequestHeaders());
		if (!current) return null;
		const { id, name, email, twoFactorEnabled } = current.user;
		const { confirmsByMail } = await import("./confirm.server");
		return {
			id,
			name,
			email,
			authenticator: !!twoFactorEnabled,
			byMail: !twoFactorEnabled || (await confirmsByMail(id)),
		};
	},
);
