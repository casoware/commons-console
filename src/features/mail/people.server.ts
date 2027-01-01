import { type SQLWrapper, sql } from "drizzle-orm";
import { enrolled, holds } from "../access/access-sql.server";

// Who works in a mailbox at this moment: by a right of their own, through an
// office they hold or by standing in for one, and with an account they can use.
type Id = SQLWrapper | string;
const has = (person: SQLWrapper, action: string, mailboxId: Id) =>
	sql`(${holds(person, "person", action, { mailboxId })} or ${holds(person, "office", action, { mailboxId })})`;
/** May read the conversations of this mailbox. */
export const mayRead = (person: SQLWrapper, mailboxId: Id) =>
	sql<boolean>`(${enrolled(person)} and ${has(person, "mailbox.view", mailboxId)})`;
/** Has anything to do with conversations or new messages here. */
export const mayUse = (person: SQLWrapper, mailboxId: Id) =>
	sql<boolean>`(${enrolled(person)} and (${has(person, "mailbox.view", mailboxId)} or ${has(person, "mailbox.send", mailboxId)}))`;
/** May read and answer, so a conversation can be assigned to them. */
export const mayWork = (person: SQLWrapper, mailboxId: Id) =>
	sql<boolean>`(${mayRead(person, mailboxId)} and ${has(person, "mailbox.reply", mailboxId)}
 and not exists(select 1 from mailbox retired where retired.id=${mailboxId} and retired.retired_at is not null))`;
/**
 * Holds a right to read or write here, whether or not they can use it yet. What
 * is set up for a person before their first sign-in goes by this.
 */
export const mayHold = (person: SQLWrapper, mailboxId: Id) =>
	sql<boolean>`(${has(person, "mailbox.view", mailboxId)} or ${has(person, "mailbox.reply", mailboxId)} or ${has(person, "mailbox.send", mailboxId)})`;
