import {
	and,
	asc,
	eq,
	getTableColumns,
	isNull,
	ne,
	type SQL,
	sql,
} from "drizzle-orm";
import { z } from "zod";
import type { db } from "#/db";
import {
	association,
	delegations,
	accessGrants as grants,
	mailboxes,
	matterParties,
	matters,
	offices,
	session,
	officeTerms as terms,
	user,
} from "#/db/schema";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { requestAddress } from "../account/address.server";
import { changeMail, queueMail, tryMail } from "../account/mail.server";
import { cancelAddressChange, cancelPending } from "../account/pending.server";
import { confirmFirst } from "../account/step-up";
import { hasConfirmed } from "../account/step-up.server";
import { readable } from "../matters/access.server";
import { discard } from "../outbound/gate.server";
import { displayDay } from "../ownership/model";
import { parties, union } from "../ownership/names";
import { ensure, today, zone } from "../properties/access.server";
import { shortAddress } from "../properties/address";
import { invitations, properties } from "../properties/schema";
import type { Actor } from "./access-sql.server";
import { confirmedShared } from "./permissions";
import { lockRegister, manage, type Tx } from "./register.server";
import { askShared } from "./shared.server";

type Database = typeof db;
type Reader = Pick<Database, "select">;
const taken =
	"Another account uses that address. Close that one first, or choose another address.";
const reason = z
	.string()
	.transform((text) => text.replace(/\s+/g, " ").trim())
	.pipe(z.string().min(5).max(500));
const userId = z.string().min(1).max(128);
export const accountChange = z.discriminatedUnion("action", [
	z.strictObject({ action: z.literal("close"), userId, reason }),
	z.strictObject({ action: z.literal("reopen"), userId, reason }),
	z.strictObject({
		action: z.literal("address"),
		userId,
		email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
		reason,
		shared: confirmedShared,
	}),
	z.strictObject({ action: z.literal("cancel address"), userId }),
	z.strictObject({ action: z.literal("sign out"), userId }),
]);
export type AccountChange = z.input<typeof accountChange>;

const date = (at: Date | null, timezone: string, word = "until") =>
	at
		? ` ${word} ${at.toLocaleDateString("en-US", { timeZone: timezone, dateStyle: "medium" })}`
		: "";

/** Everything an account holds now or from a later date, in plain words. */
async function holdings(
	reader: Reader,
	a: Actor,
	rights: SQL,
	target?: string,
): Promise<Map<string, string[]>> {
	const later = (table: typeof grants | typeof terms | typeof delegations) =>
		and(
			rights,
			target === undefined ? undefined : eq(table.userId, target),
			isNull(table.revokedAt),
			sql`(${table.endsAt} is null or ${table.endsAt}>statement_timestamp())`,
		);
	const timezone = sql<string>`${zone}`;
	const seats = await reader
		.select({
			userId: terms.userId,
			title: offices.title,
			endsAt: terms.endsAt,
			expectedEnd: terms.expectedEnd,
			timezone,
		})
		.from(terms)
		.innerJoin(offices, eq(offices.id, terms.officeId))
		.where(later(terms))
		.orderBy(asc(offices.title));
	const deputies = await reader
		.select({
			userId: delegations.userId,
			title: offices.title,
			endsAt: delegations.endsAt,
			timezone,
		})
		.from(delegations)
		.innerJoin(terms, eq(terms.id, delegations.termId))
		.innerJoin(offices, eq(offices.id, terms.officeId))
		.where(later(delegations))
		.orderBy(asc(offices.title));
	const held = await reader
		.select({
			userId: grants.userId,
			role: grants.role,
			action: grants.action,
			street: properties.streetAddress,
			box: mailboxes.title,
		})
		.from(grants)
		.leftJoin(properties, sql`${properties.id}::text=${grants.propertyId}`)
		.leftJoin(mailboxes, sql`${mailboxes.id}::text=${grants.mailboxId}`)
		.where(later(grants))
		.orderBy(asc(properties.streetAddress), asc(mailboxes.title));
	const nominees = await reader
		.select({ userId: association.administratorId })
		.from(association)
		.where(
			and(
				rights,
				isNull(association.acceptedAt),
				target === undefined
					? undefined
					: eq(association.administratorId, target),
			),
		);
	const matterAccess = await reader
		.select({
			userId: matterParties.userId,
			title: matters.title,
			endsOn: matterParties.endsOn,
			readable: readable(a, sql`${matters.id}`),
		})
		.from(matterParties)
		.innerJoin(matters, eq(matters.id, matterParties.matterId))
		.where(
			and(
				rights,
				target === undefined ? undefined : eq(matterParties.userId, target),
				isNull(matterParties.revokedAt),
				sql`(${matterParties.endsOn} is null or ${matterParties.endsOn}>${today})`,
			),
		)
		.orderBy(asc(matters.title));
	const found = new Map<string, Set<string>>();
	const add = (id: string | null, text: string) => {
		if (!id) return;
		found.set(id, (found.get(id) ?? new Set()).add(text));
	};
	for (const row of seats)
		add(
			row.userId,
			`${row.title}${date(row.endsAt, row.timezone) || date(row.expectedEnd, row.timezone, "expected until")}`,
		);
	for (const row of deputies)
		add(
			row.userId,
			`Delegate for ${row.title}${date(row.endsAt, row.timezone)}`,
		);
	for (const row of nominees)
		add(row.userId, "Nominated as the first administrator");
	for (const row of held)
		add(
			row.userId,
			row.action === "access.manage"
				? "Administrator"
				: row.box
					? `Access to the shared mailbox ${row.box}`
					: row.street
						? `Access to ${shortAddress(row.street)}`
						: `Personal ${row.role} access`,
		);
	// A matter's title can name a person or a debt. Only its readers see it here.
	for (const row of matterAccess)
		add(
			row.userId,
			row.readable
				? `The matter “${row.title}”${row.endsOn ? ` until ${displayDay(row.endsOn)}` : ""}`
				: "A matter that you cannot open. Somebody who can has to end it",
		);
	return new Map([...found].map(([id, list]) => [id, [...list]]));
}

export async function listAccounts(database: Database, a: Actor) {
	const rights = manage(a);
	const { id } = user;
	const me = sql`"user"."id"`;
	const address = sql<string>`lower(coalesce(${user.closedAddress},${user.email}))`;
	const names = (rows: SQL) => sql<string[]>`coalesce((${rows}),'{}'::text[])`;
	const [viewer] = await database
		.select({ zone: sql<string>`${zone}` })
		.from(user)
		.where(and(eq(id, a.userId), rights));
	if (!viewer) return null;
	const rows = await database
		.select({
			id,
			name: user.name,
			address,
			verified: user.emailVerified,
			createdAt: user.createdAt,
			lastSignInAt: user.lastSignInAt,
			closedAt: user.closedAt,
			closedReason: user.closedReason,
			authenticator: user.twoFactorEnabled,
			methods: names(
				sql`select array_agg(distinct m.provider_id order by m.provider_id) from account m where m.user_id=${id}`,
			),
			sessions: sql<number>`(select count(*)::int from "session" s where s.user_id=${me} and s.expires_at>statement_timestamp())`,
			// Approved for a home as this person, now or earlier.
			people: names(
				sql`select array_agg(distinct p.name order by p.name) from home_invitation i join property_relationship r on r.id=i.relationship_id join person p on p.id=r.person_id where i.user_id=${id} and i.approved_at is not null`,
			),
			// Only the address matches. Nobody has confirmed who uses it.
			namesakes: names(
				sql`select array_agg(distinct p.name order by p.name) from person p where lower(p.email)=${address}`,
			),
			shared: names(
				sql`select array_agg(distinct b.title order by b.title) from mailbox b where ${address}=lower(b.address) or ${address}=any(select lower(x) from unnest(b.aliases) x)`,
			),
			marked: sql<boolean>`exists(select 1 from shared_address s where s.address=${address})`,
			contact: sql<boolean>`exists(select 1 from association c where lower(c.contact_email)=${address})`,
			individuals: names(
				sql`select array_agg(p.name order by p.name) from person p where lower(p.email)=${address} and p.kind='individual'`,
			),
			pending: sql<
				string | null
			>`(select c.email from account_address_change c where c.user_id=${me} and c.confirmed_at is null and c.cancelled_at is null and c.expires_at>statement_timestamp())`,
		})
		.from(user)
		.where(rights)
		.orderBy(asc(user.name), asc(user.email));
	// The addresses the server itself sends from and takes replies at.
	const own = [
		process.env.EMAIL_FROM_ADDRESS,
		process.env.EMAIL_REPLY_TO_ADDRESS,
	].map((text) => text?.toLowerCase());
	const held = await holdings(database, a, rights);
	return {
		zone: viewer.zone,
		accounts: rows.map(({ shared, marked, contact, individuals, ...row }) => {
			const warnings = shared.map(
				(title) => `Also the shared mailbox ${title}`,
			);
			if (marked) warnings.unshift("Marked as a shared address in Settings");
			if (contact) warnings.push("Also the association’s contact address");
			if (own.includes(row.address))
				warnings.push("Also the address this application sends mail from");
			// One record can name a couple, and one person can have two records.
			const residents = union(
				[],
				individuals.flatMap((name) => parties(name)),
			);
			if (residents.length > 1)
				warnings.push(
					`Given for a home: on the roster for ${residents.join(" and ")}`,
				);
			else if (!residents.length && row.namesakes.length)
				warnings.push("On the roster for a trust or an organization");
			return {
				...row,
				self: row.id === a.userId,
				holds: held.get(row.id) ?? [],
				namesakes: row.people.length ? [] : row.namesakes,
				warnings: row.closedAt ? [] : warnings,
			};
		}),
	};
}
export type AccountRow = NonNullable<
	Awaited<ReturnType<typeof listAccounts>>
>["accounts"][number];

/** A closed account keeps its own address here. Mail to this one goes nowhere. */
const placeholder = (id: string) => `closed-${id}@closed.invalid`.toLowerCase();

async function revoke(tx: Tx, id: string) {
	const ended = await tx
		.delete(session)
		.where(eq(session.userId, id))
		.returning({ id: session.id });
	return ended.length;
}

/**
 * Close, reopen, move or sign out an account. Only an administrator can, and
 * never for their own account, so one who can sign in always remains.
 */
export async function changeAccount(
	database: Database,
	a: Actor,
	raw: AccountChange,
	mail = queueMail,
	tell = tryMail,
) {
	const parsed = accountChange.safeParse(raw);
	ensure(
		parsed.success,
		"Enter a complete email address and a reason of at least 5 characters.",
	);
	const input = parsed.data;
	const notice = await database.transaction(async (tx) => {
		const rights = manage(a);
		ensure(await lockRegister(tx, a));
		ensure(
			input.userId !== a.userId,
			input.action === "close"
				? "You cannot close your own account. Another administrator can."
				: "Use Account security to change your own account.",
		);
		if (input.action !== "sign out" && input.action !== "cancel address")
			ensure(await hasConfirmed(tx, a), confirmFirst);
		// Blocks a grant, a seat or a confirmation for this account until the end.
		const [target] = await tx
			.select(getTableColumns(user))
			.from(user)
			.where(and(rights, eq(user.id, input.userId)))
			.for("update");
		ensure(target);
		const record = (action: string, metadata: object = {}) =>
			appendAuditEvent(tx, {
				action,
				actor: createAuditActor("user", a.userId),
				subject: createAuditSubject("user", target.id),
				metadata: { officeId: a.officeId ?? null, ...metadata },
			});
		const unused = async (email: string) => {
			const [other] = await tx
				.select({ id: user.id })
				.from(user)
				.where(
					and(
						eq(sql`lower(${user.email})`, email.toLowerCase()),
						ne(user.id, target.id),
					),
				);
			return !other;
		};
		switch (input.action) {
			case "close": {
				ensure(!target.closedAt, "This account is already closed.");
				// The caller's rights are settled. Filtering by them here would read
				// as "holds nothing" if they ended just now.
				const holds = (await holdings(tx, a, sql`true`, target.id)).get(
					target.id,
				);
				ensure(
					!holds,
					`End or reassign these first: ${holds?.join("; ")}. Offices and personal access are under Offices and access, homes under Properties, matters under Matters.`,
				);
				const ended = await revoke(tx, target.id);
				await cancelPending(tx, target.id, target.email);
				await tx
					.update(invitations)
					.set({ revokedAt: sql`statement_timestamp()`, revokedBy: a.userId })
					.where(
						and(
							eq(invitations.userId, target.id),
							isNull(invitations.grantId),
							isNull(invitations.revokedAt),
						),
					);
				await discard(tx, "account.invitation", sql`${target.email}`, a.userId);
				await tx
					.update(user)
					.set({
						email: placeholder(target.id),
						closedAt: sql`statement_timestamp()`,
						closedAddress: target.email,
						closedReason: input.reason,
						updatedAt: new Date(),
					})
					.where(eq(user.id, target.id));
				await record("account.close", {
					reason: input.reason,
					sessions: ended,
				});
				return changeMail(target.email, "closed");
			}
			case "reopen": {
				const address = target.closedAddress;
				ensure(address, "This account is not closed.");
				ensure(await unused(address), taken);
				// A sign-in that was under way when the account closed.
				await revoke(tx, target.id);
				await tx
					.update(user)
					.set({
						email: address,
						closedAt: null,
						closedAddress: null,
						closedReason: null,
						updatedAt: new Date(),
					})
					.where(eq(user.id, target.id));
				await record("account.reopen", { reason: input.reason });
				return changeMail(address, "reopened");
			}
			case "address": {
				ensure(!target.closedAt, "This account is closed. Reopen it first.");
				ensure(
					input.email !== target.email.toLowerCase(),
					"The account already uses this address.",
				);
				ensure(await unused(input.email), taken);
				await askShared(tx, rights, input.email, !!input.shared);
				await requestAddress(tx, a, target, input, mail);
				await record("account.address.request", { reason: input.reason });
				return;
			}
			case "cancel address": {
				await cancelAddressChange(tx, target.id);
				await record("account.address.cancel");
				return;
			}
			case "sign out":
				await record("account.sessions.revoke", {
					sessions: await revoke(tx, target.id),
				});
		}
	});
	if (notice) await tell(notice);
}
