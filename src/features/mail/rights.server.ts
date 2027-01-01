import { type SQLWrapper, sql } from "drizzle-orm";
import type { db } from "#/db";
import {
	type AuditWriter,
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { PublicError } from "#/lib/public-error";
import type { Actor, JobActor } from "../access/access-sql.server";
import { can, canQueued } from "../access/access-sql.server";

export type Database = typeof db;
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Permission = "view" | "reply" | "send" | "manage";
type Box = string | SQLWrapper;
// A retired mailbox can be read, and nothing else.
const inUse = (p: Permission, mailboxId: Box) =>
	p === "view"
		? sql``
		: sql` and not exists(select 1 from mailbox retired where retired.id=${mailboxId} and retired.retired_at is not null)`;
export const right = (a: Actor, p: Permission, mailboxId: Box) =>
	sql<boolean>`(${can(a, `mailbox.${p}`, { mailboxId })}${inUse(p, mailboxId)})`;
/** For what readers of a mailbox do to its conversations. */
export const workRight = (a: Actor, mailboxId: Box) =>
	sql<boolean>`(${right(a, "view", mailboxId)}${inUse("reply", mailboxId)})`;
export const queued = (a: JobActor, p: Permission, mailboxId: Box) =>
	sql<boolean>`(${canQueued(a, `mailbox.${p}`, { mailboxId })}${inUse(p, mailboxId)})`;
export const sendRight = (a: Actor, p: Box, reply: boolean) =>
	reply
		? sql<boolean>`(${right(a, "view", p)} and ${right(a, "reply", p)})`
		: right(a, "send", p);
export const queuedSend = (a: JobActor, p: Box, reply: boolean) =>
	reply
		? sql<boolean>`(${queued(a, "view", p)} and ${queued(a, "reply", p)})`
		: queued(a, "send", p);
export function check(condition: unknown): asserts condition {
	if (!condition) throw new PublicError("Mail unavailable");
}
export function logMail(
	tx: AuditWriter,
	a: JobActor,
	action: string,
	id: string,
	subject = "mail",
) {
	return appendAuditEvent(tx, {
		actor: createAuditActor("user", a.userId),
		subject: createAuditSubject(subject, id),
		action: `mail.${action}`,
		metadata: { officeId: a.officeId ?? null },
	});
}
// Synchronization acts for the association, not for a person.
export function logSync(tx: AuditWriter, action: string, id: string) {
	return appendAuditEvent(tx, {
		actor: createAuditActor("system"),
		subject: createAuditSubject("mail", id),
		action: `mail.${action}`,
	});
}
export function attribution(a: JobActor) {
	return { actorId: a.userId, officeId: a.officeId ?? null };
}
