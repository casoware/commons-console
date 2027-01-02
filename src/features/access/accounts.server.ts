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
import {
	changeMail,
	nothingMailed,
	queueMail,
	tryMail,
	withMail,
} from "../account/mail.server";
import { cancelAddressChange, cancelPending } from "../account/pending.server";
import { confirmFirst } from "../account/step-up";
import { hasConfirmed } from "../account/step-up.server";
import { count } from "../account/throttle.server";
import { answersMail } from "../mail/people.server";
import { readable } from "../matters/access.server";
import { discard } from "../outbound/gate.server";
import { displayDay } from "../ownership/model";
import { parties, union } from "../ownership/names";
import { ensure, formerHolder, today, zone } from "../properties/access.server";
import { shortAddress } from "../properties/address";
import { invitations, properties } from "../properties/schema";
import { waitText } from "../protection/model";
import type { Actor } from "./access-sql.server";
import { inviteAgain } from "./invite.server";
import type { Help } from "./levels";
import {
	helps,
	helpsAmong,
	helpsAnybody,
	levelOf,
	mayHelp,
	whyNot,
} from "./levels.server";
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
	// Three messages to the address of the account, and to nobody else.
	...(["invite", "link", "reset"] as const).map((action) =>
		z.strictObject({
			action: z.literal(action),
			userId,
			shared: confirmedShared,
		}),
	),
]);
export type AccountChange = z.input<typeof accountChange>;
// The right of an Administrator behind each change.
const needs: Record<AccountChange["action"], Help> = {
	close: "close",
	reopen: "close",
	address: "address",
	"cancel address": "address",
	"sign out": "sessions",
	invite: "invite",
	link: "reset",
	reset: "reset",
};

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
	for (const row of nominees) add(row.userId, "Nominated as the superuser");
	for (const row of held)
		add(
			row.userId,
			row.action === "access.manage"
				? "Superuser"
				: row.action.startsWith("accounts.")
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

/** Several people read this address in the application: it is a mailbox of ours. */
const teamAddress = (address: SQL | string) =>
	sql<boolean>`exists(select 1 from mailbox team where lower(${address}::text)=lower(team.address) or lower(${address}::text)=any(select lower(x) from unnest(team.aliases) x))`;

export async function listAccounts(database: Database, a: Actor) {
	const rights = helpsAnybody(a, "view");
	const { id } = user;
	const me = sql`"user"."id"`;
	const address = sql<string>`lower(coalesce(${user.closedAddress},${user.email}))`;
	const names = (rows: SQL) => sql<string[]>`coalesce((${rows}),'{}'::text[])`;
	const [viewer] = await database
		.select({
			zone: sql<string>`${zone}`,
			may: mayHelp(a),
			superusers: sql<number>`(select count(distinct g.user_id)::int from access_grant g join "user" u on u.id=g.user_id
 where g.action='access.manage' and g.revoked_at is null and u.closed_at is null)`,
		})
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
			former: formerHolder(me),
			marked: sql<boolean>`exists(select 1 from shared_address s where s.address=${address})`,
			contact: sql<boolean>`exists(select 1 from association c where lower(c.contact_email)=${address})`,
			individuals: names(
				sql`select array_agg(p.name order by p.name) from person p where lower(p.email)=${address} and p.kind='individual'`,
			),
			level: levelOf(me),
			// Signs messages of a shared mailbox.
			signs: answersMail(me),
			// What the viewer may do for this account.
			can: sql<
				Record<Exclude<Help, "view">, boolean>
			>`jsonb_build_object(${sql.join(
				(
					[
						"invite",
						"reset",
						"address",
						"sessions",
						"close",
						"settings",
					] satisfies Help[]
				).flatMap((help) => [
					sql`${help}::text`,
					helpsAmong(viewer.may, help, me),
				]),
				sql`,`,
			)})`,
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
		superuser: !!viewer.may["access.manage"],
		superusers: viewer.superusers,
		invites: !!(viewer.may["access.manage"] || viewer.may["accounts.invite"]),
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
				// Nothing ends by itself, so somebody looks at these.
				former: !row.closedAt && row.former,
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
 * Close, reopen, move or sign out an account, or send its holder a message to
 * sign in with. Nobody does it for their own account, so a superuser who can
 * sign in always remains. `helps` decides what an Administrator may do for whom.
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
	const help = needs[input.action];
	const after = await database.transaction(async (tx) => {
		const rights = helpsAnybody(a, help);
		ensure(await lockRegister(tx, a, `accounts.${help}`));
		ensure(
			input.userId !== a.userId,
			input.action === "close"
				? "You cannot close your own account. Somebody else has to."
				: "Use Account security to change your own account.",
		);
		if (["close", "reopen", "address"].includes(input.action))
			ensure(await hasConfirmed(tx, a), confirmFirst);
		// Blocks a grant, a seat or a confirmation for this account until the end.
		const [target] = await tx
			.select({
				...getTableColumns(user),
				allowed: helps(a, help, sql`"user"."id"`),
				superuser: manage(a),
			})
			.from(user)
			.where(and(rights, eq(user.id, input.userId)))
			.for("update");
		ensure(target);
		ensure(target.allowed, await whyNot(tx, target.id));
		// The team reads what arrives there, whoever asks included, so a message with
		// a link or code is not for the person alone. A superuser can allow it.
		const personal = async (email: string) => {
			const [row] = await tx
				.select({ team: teamAddress(email) })
				.from(sql`(values(1)) as address`);
			ensure(
				target.superuser || !row.team,
				`${email} is a shared mailbox of the association. Everybody who reads it could sign in to this account, so only a superuser can do this.`,
			);
		};
		const record = (action: string, metadata: object = {}) =>
			appendAuditEvent(tx, {
				action,
				actor: createAuditActor("user", a.userId),
				subject: createAuditSubject("user", target.id),
				metadata: {
					officeId: a.officeId ?? null,
					as: target.superuser ? "superuser" : "administrator",
					...metadata,
				},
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
				return () => tell(changeMail(target.email, "closed"));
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
				return () => tell(changeMail(address, "reopened"));
			}
			case "address": {
				ensure(!target.closedAt, "This account is closed. Reopen it first.");
				ensure(
					input.email !== target.email.toLowerCase(),
					"The account already uses this address.",
				);
				ensure(await unused(input.email), taken);
				await personal(input.email);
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
				return;
			case "invite":
			case "link":
			case "reset": {
				const { action } = input;
				ensure(!target.closedAt, "This account is closed. Reopen it first.");
				ensure(
					action === "invite" || target.emailVerified,
					"This person has never signed in. Send the invitation again instead.",
				);
				await personal(target.email);
				await askShared(tx, rights, target.email, !!input.shared);
				const { allowed, wait } = await count("mail", target.email, tx);
				ensure(allowed, waitText(wait));
				// Recorded before it leaves, so nothing is sent without a trace.
				await record(`account.help.${action}`);
				if (action === "invite") await inviteAgain(tx, target, mail);
				else return () => sendSignIn(action, target.email);
			}
		}
	});
	await after?.();
}

/**
 * The sign-in page’s own messages, asked for by an administrator. Better Auth
 * makes the secret and hands it to the message. It is not in the answer, so
 * whoever asked never has it.
 */
async function sendSignIn(action: "link" | "reset", email: string) {
	const { auth } = await import("#/lib/auth");
	await withMail(async () => {
		if (action === "reset")
			await auth.api.requestPasswordReset({ body: { email } });
		else
			await auth.api.signInMagicLink({
				body: { email, callbackURL: "/app" },
				headers: new Headers(),
			});
		ensure(
			!nothingMailed(),
			"The message was not sent. Refresh and try again.",
		);
	}, true);
}
