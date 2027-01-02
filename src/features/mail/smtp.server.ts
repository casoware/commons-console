import nodemailer from "nodemailer";
import { admit, type Item } from "../outbound/gate.server";
import type { composeMail } from "./outgoing.server";

// A shared mailbox always signs in over a secure connection. The mail server of
// the installation is set up by whoever runs it, as for account mail.
type Login = {
	host: string;
	port: number;
	security: "tls" | "starttls" | "opportunistic";
	user?: string;
	password?: string;
};
const openSmtp = (login: Login) =>
	nodemailer.createTransport({
		host: login.host,
		port: login.port,
		secure: login.security === "tls",
		requireTLS: login.security === "starttls",
		...(login.user
			? { auth: { user: login.user, pass: login.password }, forceAuth: true }
			: {}),
		disableFileAccess: true,
		disableUrlAccess: true,
		logger: false,
		debug: false,
		connectionTimeout: 10000,
		greetingTimeout: 10000,
		socketTimeout: 30000,
		dnsTimeout: 5000,
	});

/** Connects, secures the connection and signs in. Sends no message. */
export async function verifySmtp(login: Login) {
	const transport = openSmtp(login);
	try {
		await transport.verify();
	} finally {
		transport.close();
	}
}

// The only way out for mail of the shared mailboxes, and for messages of the
// association with a file. It checks the envelope,
// which is what the mail server acts on and includes blind recipients. While
// mail is limited, a message to anyone who is not allowed stops here.
export async function sendSmtp(
	login: Login,
	message: Awaited<ReturnType<typeof composeMail>>,
	subject: string,
	item: Item,
	open = openSmtp,
) {
	let admitted: boolean;
	try {
		admitted = await admit(message.envelope.to, subject, item);
	} catch {
		// Without an answer nothing is sent.
		return { outcome: "failed" as const, accepted: 0 };
	}
	if (!admitted) return { outcome: "restricted" as const, accepted: 0 };
	const transport = open(login);
	try {
		const result = await transport.sendMail(message);
		return {
			outcome: result.rejected.length
				? ("partial" as const)
				: ("sent" as const),
			accepted: result.accepted.length,
		};
	} catch (error) {
		const code = (error as { responseCode?: number }).responseCode;
		return {
			outcome:
				code && code >= 400 ? ("failed" as const) : ("uncertain" as const),
			accepted: 0,
		};
	} finally {
		transport.close();
	}
}
