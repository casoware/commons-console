import { ImapFlow } from "imapflow";
import type { Credentials } from "./credentials.server";

export const maxBytes = 16 * 1024 * 1024;
export type MailClient = Pick<
	ImapFlow,
	| "append"
	| "close"
	| "connect"
	| "fetchAll"
	| "fetchOne"
	| "list"
	| "mailboxOpen"
	| "search"
	| "usable"
>;
export type Connect = (login: Credentials["imap"]) => MailClient;
export const openImap: Connect = (login) => {
	const client = new ImapFlow({
		host: login.host,
		port: login.port,
		auth: { user: login.user, pass: login.password },
		secure: login.security === "tls",
		doSTARTTLS: login.security === "starttls" ? true : undefined,
		logger: false,
		disableAutoIdle: true,
		// Every body is requested with an explicit length below this ceiling.
		maxLiteralSize: maxBytes + 1024,
		connectionTimeout: 10000,
		greetingTimeout: 10000,
		socketTimeout: 30000,
	});
	client.on("error", () => client.close());
	return client;
};

// Runs one connected session and always closes it, also when aborted.
export async function withImap<T>(
	login: Credentials["imap"],
	signal: AbortSignal,
	connect: Connect,
	run: (client: MailClient) => Promise<T>,
) {
	signal.throwIfAborted();
	const client = connect(login);
	const abort = () => client.close();
	signal.addEventListener("abort", abort, { once: true });
	try {
		await client.connect();
		return await run(client);
	} finally {
		signal.removeEventListener("abort", abort);
		client.close();
	}
}
