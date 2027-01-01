import { AsyncLocalStorage } from "node:async_hooks";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "#/db";
import { user } from "#/db/schema";
import { env } from "#/env";
import { resolveEmailConfig } from "#/integrations/email/config.server";
import { renderPasswordEmail } from "#/integrations/email/password.server";
import { defineJob } from "#/integrations/jobs/types";
import { getLogger } from "#/integrations/observability/runtime.server";
import { safeInternalRedirect } from "#/lib/safe-redirect";

const appName = "Commons Console";
const content = z.strictObject({
	to: z.email(),
	subject: z.string(),
	text: z.string(),
	html: z.string().optional(),
	// Skip a code or link that has expired while the queue was stopped.
	expiresAt: z.number().optional(),
	// Anybody can type an address on the sign-in screen. Deliver only to accounts.
	accountOnly: z.boolean().optional(),
});
export type AccountMail = z.infer<typeof content>;

const escapeHtml = (value: string) =>
	value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
function page(heading: string, body: string, notes: string[]) {
	return `<!doctype html><html lang="en"><body><h1>${heading}</h1>${body}${notes.map((note) => `<p>${escapeHtml(note)}</p>`).join("")}</body></html>`;
}
const ignore = "If you did not ask for this, ignore this message.";
const later = (minutes: number) => Date.now() + minutes * 60_000;

// Tokens travel in the fragment, which browsers keep out of requests, access
// logs and referrers. The page asks for a click, so mail scanners that open
// links do not use them up.
export function signInLink(
	to: string,
	token: string,
	destination: string,
): AccountMail {
	const link = new URL("/sign-in", env.APP_BASE_URL);
	link.hash = new URLSearchParams({
		link: token,
		to: safeInternalRedirect(destination),
	}).toString();
	const notes = ["The link works once and expires in 15 minutes.", ignore];
	return {
		to,
		subject: `Sign in to ${appName}`,
		text: [`Sign in to ${appName}`, link.href, ...notes].join("\n\n"),
		html: page(
			`Sign in to ${appName}`,
			`<p><a href="${escapeHtml(link.href)}">Sign in to ${appName}</a></p>`,
			notes,
		),
		expiresAt: later(15),
		accountOnly: true,
	};
}
const purposes = {
	"sign-in": "Your sign-in code",
	factor: "Your code to finish signing in",
	confirm: "Your confirmation code",
	address: "Confirm your new email address",
};
export function codeMail(
	to: string,
	code: string,
	purpose: keyof typeof purposes,
): AccountMail {
	const notes = [
		`Enter it in ${appName} within 10 minutes. It works once. Nobody from the association will ask you for it.`,
		purpose === "factor" || purpose === "confirm"
			? "If you did not ask for this, somebody may be using your account. Change your password and sign out other devices under Account security."
			: ignore,
	];
	return {
		to,
		subject: `${purposes[purpose]} for ${appName}`,
		text: [`${purposes[purpose]}: ${code}`, ...notes].join("\n\n"),
		html: page(
			purposes[purpose],
			`<p style="font-size:2em;letter-spacing:.2em"><strong>${escapeHtml(code)}</strong></p>`,
			notes,
		),
		expiresAt: later(10),
		...(purpose === "sign-in" ? { accountOnly: true } : {}),
	};
}
export function passwordMail(to: string, token: string): AccountMail {
	const link = new URL("/sign-in", env.APP_BASE_URL);
	link.hash = new URLSearchParams({ reset: token }).toString();
	return {
		to,
		...renderPasswordEmail({
			appName,
			appBaseUrl: env.APP_BASE_URL,
			url: link.href,
		}),
		expiresAt: later(30),
	};
}
export const changes = {
	address:
		"The email address of your account was changed. This address no longer signs in.",
	password: "The password of your account was changed.",
	"password removed": "The password of your account was removed.",
	authenticator: "An authenticator app was set up for your account.",
	"authenticator removed":
		"The authenticator app was removed from your account.",
	"recovery codes":
		"The recovery codes of your account were replaced. The previous codes no longer work.",
	social: "A Google or Facebook sign-in was linked to your account.",
	"social removed":
		"A Google or Facebook sign-in was removed from your account.",
	restored: "The server operator gave your account administrator access.",
	"restored for another account":
		"The server operator gave another account administrator access. You receive this because you are an administrator.",
} as const;
export function changeMail(
	to: string,
	change: keyof typeof changes,
): AccountMail {
	return {
		to,
		subject: `Your ${appName} sign-in changed`,
		text: `${changes[change]}\n\nIf this was not you, contact the association now.`,
	};
}
// No credential inside. Typing the address on the sign-in screen sends a
// fresh link or code, so an invitation never expires on its own.
export function invitationLink(path: string, email: string) {
	const link = new URL(path, env.APP_BASE_URL);
	link.hash = new URLSearchParams({ email }).toString();
	return link.href;
}

// The queue table is no place for a working code. Seal the whole message.
const seal = (mail: AccountMail) =>
	symmetricEncrypt({
		key: env.BETTER_AUTH_SECRET,
		data: JSON.stringify(content.parse(mail)),
	});
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** Fails at once when nothing could deliver the message or the queue is down. */
export async function queueMail(mail: AccountMail, tx?: Tx) {
	resolveEmailConfig();
	const payload = { sealed: await seal(mail) };
	const jobs = await import("#/integrations/jobs/client.server");
	if (tx) await jobs.sendJobInTransaction(tx, "account.email", payload);
	else await jobs.sendJob("account.email", payload);
}
/** For a notice about a change that is already made. A failure is only logged. */
export async function tryMail(mail: AccountMail) {
	try {
		await queueMail(mail);
	} catch {
		getLogger().error({}, "Account email could not be queued");
	}
}

// Better Auth catches what a mail callback throws and still answers that it
// sent the message. Note the failure here, so that the request itself fails.
const requests = new AsyncLocalStorage<{ mailed: boolean; failed: boolean }>();
export class MailUnavailable extends Error {
	constructor() {
		super("Email is not available now. Try again later.");
	}
}
/** Hand over a message that somebody will wait for. withMail reports a failure. */
export async function requireMail(mail: AccountMail, hand = queueMail) {
	const request = requests.getStore();
	if (request) request.mailed = true;
	try {
		await hand(mail);
	} catch {
		getLogger().error({}, "Account email could not be handed over");
		if (!request) throw new MailUnavailable();
		request.failed = true;
	}
}
/** True while a request has not handed over a message. */
export const nothingMailed = () => requests.getStore()?.mailed === false;
/** Run a Better Auth call and throw MailUnavailable if its message was lost. */
export async function withMail<T>(work: () => Promise<T>) {
	const request = { mailed: false, failed: false };
	const result = await requests.run(request, work);
	if (request.failed) throw new MailUnavailable();
	return result;
}

export async function deliverMail(mail: AccountMail) {
	const { getApplicationEmail } = await import("#/lib/email.server");
	const { to, subject, text, html } = mail;
	const result = await getApplicationEmail().sendEmail({
		to: [{ address: to }],
		subject,
		text,
		...(html ? { html } : {}),
	});
	if (result.outcome !== "accepted") throw new Error("Delivery unconfirmed");
}
export async function openMail(sealed: string, send = deliverMail) {
	const mail = content.parse(
		JSON.parse(
			await symmetricDecrypt({ key: env.BETTER_AUTH_SECRET, data: sealed }),
		),
	);
	if (mail.expiresAt && mail.expiresAt < Date.now()) return { skipped: true };
	if (mail.accountOnly) {
		const [known] = await db
			.select({ id: user.id })
			.from(user)
			.where(eq(user.email, mail.to.toLowerCase()));
		if (!known) return { skipped: true };
	}
	await send(mail);
	return { accepted: true };
}
// One attempt. Losing the connection after acceptance is ambiguous, and the
// person can ask for another message.
export const accountEmail = defineJob({
	payload: z.strictObject({ sealed: z.string().max(65_536) }),
	queue: {
		deleteAfterSeconds: 3600,
		expireInSeconds: 120,
		retryDelay: 10,
		retryLimit: 0,
	},
	async handler({ sealed }) {
		try {
			return await openMail(sealed);
		} catch {
			throw new Error("Account email unavailable");
		}
	},
});
