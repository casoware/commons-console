import { and, eq, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import type { Database } from "../properties/access.server";
import type { HeldKind } from "./model";
import { heldMail } from "./schema";

type Reader = Pick<Database, "select">;

// Administrators always receive mail. Nobody else could lift the restriction,
// and without a sign-in code they could not either.
const administrator = sql`exists(select 1 from "user" u where lower(u.email)=lower(recipient.address) and (
 exists(select 1 from access_grant g where g.user_id=u.id and g.action='access.manage'
 and g.revoked_at is null and g.starts_at<=statement_timestamp() and (g.ends_at is null or g.ends_at>statement_timestamp()))
 or exists(select 1 from association a where a.administrator_id=u.id and a.accepted_at is null)))`;
// Mail to an address that several people read reaches more than the officer, so
// holding an office does not let it through.
const listed = sql`exists(select 1 from mail_restriction r where lower(recipient.address)=any(r.addresses)
 or split_part(lower(recipient.address),'@',2)=any(r.domains)
 or (r.office_holders and exists(select 1 from office_term t join "user" u on u.id=t.user_id
 where lower(u.email)=lower(recipient.address) and t.revoked_at is null and t.starts_at<=statement_timestamp() and t.ends_at>statement_timestamp())
 and not exists(select 1 from shared_address s where s.address=lower(recipient.address))))`;
// One plain address. Anything a mail library could read as a list, a name or
// another spelling is not allowed.
const plain = sql`recipient.address ~ '^[A-Za-z0-9.!#$%&''*+/=?^_\`{|}~-]+@[A-Za-z0-9-]+([.][A-Za-z0-9-]+)*$'`;

const permitted = sql`coalesce(${plain} and (${listed} or ${administrator}),false)`;
const ask = (answer: SQL, address: SQLWrapper) =>
	sql<boolean>`(select ${answer} from (select (${address})::text as address) recipient)`;

export const restricted = sql<boolean>`coalesce((select r.limited from mail_restriction r),true)`;
/** Whether the list covers this address, in force or not. */
export const covered = (address: SQLWrapper) => ask(permitted, address);
/** True when mail to this address would be held now. The only rule there is. */
export const withheld = (address: SQLWrapper) =>
	ask(sql`${restricted} and not ${permitted}`, address);

/** Those of these recipients who would not get a message now. */
export async function withheldAmong(database: Reader, addresses: string[]) {
	if (!addresses.length) return [];
	const rows = await database
		.select({ address: sql<string>`given.address` })
		.from(
			sql`unnest(${sql.param(normal(addresses))}::text[]) as given(address)`,
		)
		.where(withheld(sql`given.address`));
	return rows.map((row) => row.address);
}
const normal = (addresses: string[]) =>
	[...new Set(addresses.map((address) => address.toLowerCase()))].sort();

/** What a sender says about its message. `ref` is the record that sends it. */
export type Item = {
	kind: HeldKind;
	ref: string;
	database?: Database;
	// The encrypted invitation, for the one kind that has no record of its own.
	sealed?: string;
};

// Every sender calls this right before it opens a connection, with the
// recipients the mail server would be given. False means the message is now in
// the held list and must not be sent, to anybody. A message is never split.
export async function admit(
	recipients: string[],
	subject: string,
	{ kind, ref, sealed, database }: Item,
) {
	const open: Database = database ?? (await import("#/db")).db;
	const to = normal(recipients);
	return open.transaction(async (tx) => {
		const { length: blocked } = await withheldAmong(tx, to);
		// A release covers one attempt at exactly this message and recipients. It
		// is used up here, whether or not it was still needed.
		const [released] = await tx
			.update(heldMail)
			.set({ state: "sent", updatedAt: new Date() })
			.where(
				and(
					eq(heldMail.kind, kind),
					eq(heldMail.ref, ref),
					eq(heldMail.state, "released"),
					sql`${heldMail.updatedAt}>statement_timestamp()-interval '1 day'`,
					sql`${heldMail.recipients}=${sql.param(to)}::text[]`,
				),
			)
			.returning({ id: heldMail.id });
		if (!blocked || released) return true;
		const latest = {
			recipients: to,
			subject,
			blocked,
			sealed: sealed ?? null,
		};
		await tx
			.insert(heldMail)
			.values({ kind, ref, ...latest })
			.onConflictDoUpdate({
				target: [heldMail.kind, heldMail.ref],
				targetWhere: sql`${heldMail.state}='held'`,
				set: {
					...latest,
					attempts: sql`${heldMail.attempts}+1`,
					updatedAt: new Date(),
				},
			});
		return false;
	});
}

/** Closes held messages whose own record no longer waits for them. */
export const discard = (
	tx: Pick<Database, "update">,
	kind: HeldKind,
	refs: SQL,
	by: string,
) =>
	tx
		.update(heldMail)
		.set({
			state: "discarded",
			sealed: null,
			resolvedBy: by,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(heldMail.kind, kind),
				eq(heldMail.state, "held"),
				sql`${heldMail.ref} in (${refs})`,
			),
		);
