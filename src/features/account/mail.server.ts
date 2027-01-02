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
import { PublicError } from "#/lib/public-error";
import { safeInternalRedirect } from "#/lib/safe-redirect";
import { heldText } from "../outbound/model";
import { mailName, sentBy } from "../site/name.server";
import { codeMinutes } from "./step-up";

const content = z.strictObject({
	// Invitations are written by the features that invite. Everything else is
	// written below and says what it is.
	kind: z
		.enum([
			"account.invitation",
			"account.signin",
			"account.code",
			"account.password",
			"account.change",
			"account.address",
		])
		.default("account.invitation"),
	to: z.email(),
	subject: z.string(),
	text: z.string(),
	html: z.string().optional(),
	// Skip a secret that has expired while the queue was stopped.
	expiresAt: z.number().optional(),
	// Anybody can type an address on the sign-in screen. Deliver only to accounts.
	accountOnly: z.boolean().optional(),
});
export type AccountMail = z.input<typeof content>;
/** A message that still needs the name of the community. The senders fill it in. */
export type NamedMail = (name: string) => AccountMail;
type Mail = AccountMail | NamedMail;

const escapeHtml = (value: string) =>
	value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
// A phone shows the first words of a message on its lock screen. They come from
// the opening lines, and the padding keeps a code further down out of them.
const padding = "&#8199;&#65279;&#847;".repeat(100);
function page(
	heading: string,
	body: string,
	[opening, ...notes]: string[],
	footer: string,
) {
	const paragraphs = (lines: string[]) =>
		lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("");
	return `<!doctype html><html lang="en"><body><div style="display:none;max-height:0;overflow:hidden">${escapeHtml(opening)}${padding}</div><h1>${escapeHtml(heading)}</h1>${body}${paragraphs([opening, ...notes])}<hr><p><small>${escapeHtml(footer)}</small></p></body></html>`;
}
const large = (code: string) =>
	`<p style="font-size:2em;letter-spacing:.2em"><strong>${escapeHtml(code)}</strong></p>`;
const ignore = "If you did not ask for this, ignore this message.";
const helped =
	"Somebody at the association sent you this to help you sign in. Only you can use it. Nobody else has the code or the link, and nobody from the association will ask you for them.";
const later = (minutes: number) => Date.now() + minutes * 60_000;

/**
 * The one message to sign in with. Its link carries the same code to the page
 * where it can be typed, in the query, because some proxies and mail programs
 * drop a fragment. The page asks for a click, so mail scanners that open links
 * do not use it up.
 */
export const signInMail =
	(to: string, code: string, destination?: string): NamedMail =>
	(name) => {
		const link = new URL("/sign-in", env.APP_BASE_URL);
		const path = safeInternalRedirect(destination);
		if (path !== safeInternalRedirect(undefined))
			link.searchParams.set("redirect", path);
		link.searchParams.set("email", to);
		link.searchParams.set("code", code);
		const heading = `Sign in to ${name}`;
		const help = fromAdministrator();
		const use = help
			? "Open the link on any device, or enter the code on the sign-in page under “I have a code”."
			: "Enter the code on the sign-in page, or open the link on any device.";
		const works = `Either signs you in once, within ${codeMinutes} minutes, and then both stop working. A newer message replaces this one.`;
		const warning = help ? helped : ignore;
		const footer = sentBy(
			name,
			help
				? helping
				: "somebody asked on the sign-in page to sign in with this address",
		);
		return {
			kind: "account.signin",
			to,
			subject: heading,
			text: [
				heading,
				`${use} ${works}`,
				`Code: ${code}`,
				link.href,
				warning,
				footer,
			].join("\n\n"),
			html: page(
				heading,
				`${large(code)}<p><a href="${escapeHtml(link.href)}">${escapeHtml(heading)}</a></p>`,
				[use, works, warning],
				footer,
			),
			expiresAt: later(codeMinutes),
			accountOnly: true,
		};
	};
const purposes = {
	confirm: {
		title: "Your confirmation code",
		because: "somebody is using your account",
	},
	address: {
		title: "Confirm your new email address",
		because: "somebody gave this address for their account",
	},
};
export const codeMail =
	(to: string, code: string, purpose: keyof typeof purposes): NamedMail =>
	(name) => {
		const { title, because } = purposes[purpose];
		const works = `It works once, within ${codeMinutes} minutes. Nobody from the association will ask you for it.`;
		const warning =
			purpose === "confirm"
				? "If you did not ask for this, somebody may be using your account. Change your password and sign out other devices under Account security."
				: ignore;
		const footer = sentBy(name, because);
		return {
			kind: "account.code",
			to,
			subject: `${title} for ${name}`,
			text: [
				`${title} for ${name}`,
				`Enter the code below on the page that asked for it. ${works}`,
				`Code: ${code}`,
				warning,
				footer,
			].join("\n\n"),
			html: page(
				title,
				large(code),
				[`Enter it on the page that asked for it. ${works}`, warning],
				footer,
			),
			expiresAt: later(codeMinutes),
		};
	};
export const passwordMail =
	(to: string, token: string): NamedMail =>
	(name) => {
		const link = new URL("/sign-in", env.APP_BASE_URL);
		link.hash = new URLSearchParams({ reset: token }).toString();
		return {
			kind: "account.password",
			to,
			...renderPasswordEmail({
				appName: name,
				appBaseUrl: env.APP_BASE_URL,
				url: link.href,
				footer: sentBy(
					name,
					fromAdministrator()
						? helping
						: "somebody asked to set the password of your account",
				),
			}),
			expiresAt: later(30),
		};
	};
export const changes = {
	address:
		"The email address of your account was changed. This address no longer signs in.",
	"address by administrator":
		"An administrator of the association changed the email address of your account, and the new address was confirmed. This address no longer signs in.",
	closed:
		"An administrator of the association closed your account. It can no longer sign in. Records you made stay as they are.",
	reopened:
		"An administrator of the association opened your account again. You can sign in as before.",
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
	restored: "The server operator made your account a superuser.",
	"restored for another account":
		"The server operator made another account a superuser. You receive this because you are a superuser.",
} as const;
export const changeMail =
	(to: string, change: keyof typeof changes): NamedMail =>
	(name) => ({
		kind: "account.change",
		to,
		subject: `Your sign-in to ${name} changed`,
		text: [
			changes[change],
			"If you did not expect this, contact the association now.",
			sentBy(
				name,
				change === "restored for another account"
					? "you are a superuser"
					: "this address belongs or belonged to your account",
			),
		].join("\n\n"),
	});
export const addressMail =
	(to: string, token: string): NamedMail =>
	(name) => {
		const link = new URL("/sign-in", env.APP_BASE_URL);
		link.hash = new URLSearchParams({ address: token }).toString();
		return {
			kind: "account.address",
			to,
			subject: `Confirm this address for ${name}`,
			text: [
				`An administrator of the association asked to use this address, ${to}, for an account at ${name}.`,
				"Open the link below to confirm it. The link works once and expires in 24 hours. Until then nothing changes.",
				link.href,
				"If you did not expect this, ignore this message. Whoever confirms can sign in to that account.",
				sentBy(name, "an administrator entered this address for an account"),
			].join("\n\n"),
			expiresAt: later(24 * 60),
		};
	};
// No credential inside. Typing the address on the sign-in screen sends a
// fresh message, so an invitation never expires on its own.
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
const named = async (mail: Mail, tx?: Tx) =>
	typeof mail === "function" ? mail(await mailName(tx ?? db)) : mail;
/** Fails at once when nothing could deliver the message or the queue is down. */
export async function queueMail(written: Mail, tx?: Tx) {
	resolveEmailConfig();
	const mail = await named(written, tx);
	const payload = { sealed: await seal(mail) };
	const jobs = await import("#/integrations/jobs/client.server");
	if (tx) await jobs.sendJobInTransaction(tx, "account.email", payload);
	else await jobs.sendJob("account.email", payload);
}
/** For a notice about a change that is already made. A failure is only logged. */
export async function tryMail(mail: Mail) {
	try {
		await queueMail(mail);
	} catch {
		getLogger().error({}, "Account email could not be queued");
	}
}

// Better Auth catches what a mail callback throws and still answers that it
// sent the message. Note the failure here, so that the request itself fails.
const requests = new AsyncLocalStorage<{
	mailed: boolean;
	failed?: MailUnavailable;
	// Somebody with the right asked for it on behalf of the person.
	help?: true;
}>();
const helping = "an administrator of the association sent it to you";
/** True while an administrator sends somebody a message to sign in with. */
export const fromAdministrator = () => !!requests.getStore()?.help;
export class MailUnavailable extends PublicError {
	constructor(message = "Email is not available now. Try again later.") {
		super(message);
	}
}
/** Only a command on the server meets this. A request hands mail to the queue. */
export class MailHeld extends MailUnavailable {
	constructor() {
		super(heldText);
	}
}
/** Hand over a message that somebody will wait for. withMail reports a failure. */
export async function requireMail(mail: Mail, hand = queueMail) {
	const request = requests.getStore();
	if (request) request.mailed = true;
	try {
		await hand(mail);
	} catch (error) {
		getLogger().error({}, "Account email could not be handed over");
		const failed =
			error instanceof MailUnavailable ? error : new MailUnavailable();
		if (!request) throw failed;
		request.failed = failed;
	}
}
/** True while a request has not handed over a message. */
export const nothingMailed = () => requests.getStore()?.mailed === false;
/** Run a Better Auth call and throw MailUnavailable if its message was lost. */
export async function withMail<T>(work: () => Promise<T>, help?: true) {
	const request: NonNullable<ReturnType<typeof requests.getStore>> = {
		mailed: false,
		help,
	};
	const result = await requests.run(request, work);
	if (request.failed) throw request.failed;
	return result;
}

export async function deliverMail(written: Mail) {
	const mail = await named(written);
	const { getApplicationEmail } = await import("#/lib/email.server");
	const { to, subject, text, html } = mail;
	const kind = mail.kind ?? "account.invitation";
	// A message that expires carries a link or a code. Keep nothing of it.
	const keep = kind === "account.invitation" && !mail.expiresAt;
	const result = await getApplicationEmail().sendEmail(
		{
			to: [{ address: to }],
			subject,
			text,
			...(html ? { html } : {}),
		},
		{
			kind,
			ref: to.toLowerCase(),
			...(keep ? { sealed: await seal(mail) } : {}),
		},
	);
	if (result.outcome === "held") throw new MailHeld();
	if (result.outcome !== "accepted") throw new Error("Delivery unconfirmed");
}
export async function openMail(
	sealed: string,
	send: (mail: AccountMail) => Promise<void> = deliverMail,
) {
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
	try {
		await send(mail);
	} catch (error) {
		// Listed for an administrator. The person asking is told nothing.
		if (error instanceof MailHeld) return { held: true };
		throw error;
	}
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
