import { and, eq } from "drizzle-orm";
import { mailboxes } from "#/db/schema";
import type { Actor } from "../access/access.server";
import {
	type Credentials,
	configureMail,
	credentials,
	transportFor,
} from "./credentials.server";
import { explain } from "./faults.server";
import { type Problem, problemText } from "./health";
import {
	type Connect,
	type MailClient,
	openImap,
	withImap,
} from "./imap.server";
import { connections, type Setup } from "./input";
import { check, type Database, logMail, right } from "./rights.server";
import { openSmtp } from "./smtp.server";

async function requireManager(database: Database, a: Actor, box: string) {
	const [row] = await database
		.select({ id: mailboxes.id })
		.from(mailboxes)
		.where(and(eq(mailboxes.id, box), right(a, "manage", box)));
	check(row);
}
const legs = ["imap", "smtp"] as const;
const connection = ["host", "port", "security", "user"] as const;

// The password never leaves the server. The form only learns that one is saved.
export async function readSetup(database: Database, a: Actor, box: string) {
	await requireManager(database, a, box);
	const c = await transportFor(database, box).catch(() => null);
	if (!c) return null;
	const leg = ({ host, port, security, user }: Credentials["imap"]) => ({
		host,
		port,
		security,
		user,
	});
	return {
		displayName: c.displayName,
		imap: leg(c.imap),
		smtp: leg(c.smtp),
		inboxFolder: c.inboxFolder,
		sentFolder: c.sentFolder,
	};
}

// An empty password keeps the saved one, but only for the same server and user.
// Otherwise a changed host would receive a password its editor never knew.
async function complete(database: Database, input: Setup) {
	const saved = await transportFor(database, input.mailboxId).catch(() => null);
	const missing: string[] = [];
	const filled = { ...input, imap: { ...input.imap }, smtp: { ...input.smtp } };
	for (const leg of legs) {
		const next = filled[leg];
		const kept =
			saved && connection.every((key) => saved[leg][key] === next[key]);
		if (!kept && !connections[leg].includes(`${next.port} ${next.security}`))
			return { error: "Choose one of the listed ports." };
		if (next.password) continue;
		if (kept) next.password = saved[leg].password;
		else missing.push(leg === "imap" ? "receiving mail" : "sending mail");
	}
	if (missing.length)
		return {
			error: `Enter the password for ${missing.join(" and ")}. It is needed again after a change of server or user name.`,
		};
	const parsed = credentials.safeParse(filled);
	return parsed.success
		? { value: parsed.data }
		: { error: "Inbox and Sent must be two different folders." };
}
export async function saveSetup(database: Database, a: Actor, input: Setup) {
	await requireManager(database, a, input.mailboxId);
	const { value, error } = await complete(database, input);
	if (!value) return { saved: false, message: error };
	await configureMail(database, value, a);
	return { saved: true, message: "Connection saved." };
}

export type Check = { name: string; ok: boolean; message: string };
type Probes = {
	connect?: Connect;
	verifySmtp?: (login: Credentials["smtp"]) => Promise<unknown>;
};
async function signInToSmtp(login: Credentials["smtp"]) {
	const transport = openSmtp(login);
	try {
		// Connects, secures the connection and signs in. Sends no message.
		await transport.verify();
	} finally {
		transport.close();
	}
}
async function checkFolder(
	client: MailClient,
	name: string,
	folder: string,
	sent: boolean,
): Promise<Check> {
	try {
		const { exists } = await client.mailboxOpen(folder, { readOnly: true });
		return {
			name,
			ok: true,
			message: `Found “${folder}”, ${exists.toLocaleString("en-US")} ${exists === 1 ? "message" : "messages"}.`,
		};
	} catch (error) {
		const problem = explain(error);
		if (problem !== "folder" && problem !== "provider") throw error;
		const actual = sent
			? (await client.list()).find((f) => f.specialUse === "\\Sent")?.path
			: "INBOX";
		return {
			name,
			ok: false,
			message: `There is no folder “${folder}” at the provider.${actual && actual !== folder ? ` Its ${sent ? "Sent folder" : "main folder"} is called “${actual.slice(0, 250)}”.` : ""}`,
		};
	}
}
const failed = (name: string, problem: Problem): Check => ({
	name,
	ok: false,
	message: problemText(problem),
});

// Signs in to both servers and looks for the folders. It changes nothing at the
// provider, and the answer carries no text from it beyond the folder names.
export async function testSetup(
	database: Database,
	a: Actor,
	input: Setup,
	{ connect = openImap, verifySmtp = signInToSmtp }: Probes = {},
) {
	await requireManager(database, a, input.mailboxId);
	const { value, error } = await complete(database, input);
	if (!value) return { ok: false, message: error, checks: [] };
	await logMail(database, a, "test", input.mailboxId, "mailbox");
	const receiving = async (): Promise<Check[]> => {
		const checks: Check[] = [];
		try {
			await withImap(
				value.imap,
				AbortSignal.timeout(25000),
				connect,
				async (client) => {
					checks.push({
						name: "Receiving mail",
						ok: true,
						message: "Signed in.",
					});
					checks.push(
						await checkFolder(client, "Inbox folder", value.inboxFolder, false),
					);
					checks.push(
						await checkFolder(client, "Sent folder", value.sentFolder, true),
					);
				},
			);
		} catch (error) {
			checks.push(
				failed(checks.length ? "Folders" : "Receiving mail", explain(error)),
			);
		}
		return checks;
	};
	const sending = async (): Promise<Check[]> => {
		try {
			await verifySmtp(value.smtp);
			return [
				{
					name: "Sending mail",
					ok: true,
					message: "Signed in. No message was sent.",
				},
			];
		} catch (error) {
			return [failed("Sending mail", explain(error))];
		}
	};
	const checks = (await Promise.all([receiving(), sending()])).flat();
	const ok = checks.every((c) => c.ok);
	return {
		ok,
		message: ok ? "The connection works." : "The connection does not work yet.",
		checks,
	};
}
