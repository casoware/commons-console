import {
	createCipheriv,
	createDecipheriv,
	createHash,
	hkdfSync,
	randomBytes,
	randomUUID,
} from "node:crypto";
import { ProviderError } from "@formless63/provider-http";
import { and, eq, inArray, isNull, min, or, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "#/db";
import { association } from "#/db/schema";
import { env } from "#/env";
import {
	type Actor,
	can,
	canQueued,
	type JobActor,
	under,
} from "#/features/access/access-sql.server";
import type { Channel } from "#/features/notifications/catalog";
import { wants } from "#/features/notifications/choices.server";
import { plusDays } from "#/features/payments/model";
import type { NotificationInput } from "#/integrations/notifications/notifications.server";
import { report } from "#/lib/fault.server";
import { logChange, modify, unavailable } from "./finance.server";
import {
	bankAccounts,
	bankBalances,
	bankFeed,
	bankTransactions,
} from "./finance-schema";
import { ledgerAccounts } from "./schema";
import { AccountingError, type LedgerTransaction as Tx } from "./setup.server";
import {
	type FeedAction,
	type FeedFailure,
	type FeedNotice,
	feedLimits,
	feedState,
	feedStates,
	feedUse,
	nameDigits,
} from "./simplefin";
import {
	bridge,
	ClaimFailed,
	dayIn,
	observations,
	PaymentNeeded,
	type Provider,
	type ProviderAccount,
	type ProviderNotice,
	Reconnect,
} from "./simplefin-client.server";
import { earlyLine } from "./statement-book.server";
import { importStatement, saveExceptions } from "./statement-store.server";
import { plainText, type StatementLine } from "./statements";

const connection = z.strictObject({
	access: z.string(),
	accounts: z.array(
		z.strictObject({
			key: z.uuid(),
			name: z.string(),
			remote: z.string(),
			connection: z.string().optional(),
			institution: z.string().optional(),
			cents: z.int().optional(),
			reportedOn: z.iso.date().optional(),
		}),
	),
});
type Connection = z.infer<typeof connection>;
type Known = Connection["accounts"][number];
function key() {
	return Buffer.from(
		hkdfSync(
			"sha256",
			env.BETTER_AUTH_SECRET,
			"feed",
			"SimpleFIN connection",
			32,
		),
	);
}
function seal(data: Connection) {
	const nonce = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key(), nonce);
	const bytes = Buffer.concat([
		cipher.update(JSON.stringify(data)),
		cipher.final(),
	]);
	return Buffer.concat([nonce, cipher.getAuthTag(), bytes]).toString("base64");
}
function open(value: string) {
	try {
		const bytes = Buffer.from(value, "base64");
		const decipher = createDecipheriv(
			"aes-256-gcm",
			key(),
			bytes.subarray(0, 12),
		);
		decipher.setAuthTag(bytes.subarray(12, 28));
		return connection.parse(
			JSON.parse(
				Buffer.concat([
					decipher.update(bytes.subarray(28)),
					decipher.final(),
				]).toString("utf8"),
			),
		);
	} catch {
		throw new Unreadable();
	}
}
/** The secret the connection was sealed with is not the one in use. */
class Unreadable extends Reconnect {}
/** Somebody has to act at the bank or at SimpleFIN. Trying again will not help. */
class FeedWaits extends AccountingError {}

type Notify = (
	tx: Tx,
	input: NotificationInput,
	byEmail: boolean,
) => Promise<unknown>;
// The daily refresh runs while nobody looks, so what it finds also goes out by
// email. Somebody who chose Refresh reads it on the screen.
const notify: Notify = async (tx, input, byEmail) => {
	const { createNotificationInTransaction } = await import(
		"#/integrations/notifications/transaction.server"
	);
	return createNotificationInTransaction(tx, input, byEmail ? ["email"] : []);
};

/** What the feed works with. Tests pass their own. */
type Io = {
	db: typeof db;
	provider: Provider;
	send: Notify;
	limits?: typeof feedLimits;
};
const live = (): Io => ({ db, provider: bridge(), send: notify });

const reconnectText =
	"SimpleFIN no longer accepts the stored connection. Reconnect with a new setup token.";
const unreadableText =
	"The stored connection cannot be read, because the authentication secret of this installation changed. Reconnect with a new setup token. Imported lines and matches stay as they are.";
const unavailableText =
	"SimpleFIN did not answer. Nothing was lost, and the next refresh reads the same days. Try again later.";
const limitText =
	"SimpleFIN allows a limited number of refreshes a day. Nothing was lost. Try again in an hour or more.";
const confirmText =
	"Type the name as it is shown to disconnect the feed. Nothing was changed.";
const behindBy = (through: Date | null) =>
	!through || Date.now() - through.getTime() > 48 * 3600000;
// One refresh reads a month at most, so the last one may have left days over.
const daysLeft = (feed: { through: Date | null; syncedAt: Date | null }) =>
	behindBy(feed.through) ||
	(!!feed.through &&
		!!feed.syncedAt &&
		feed.syncedAt.getTime() - feed.through.getTime() > 3600000);
const paymentText =
	"SimpleFIN asks for payment of its subscription. Renew it in your SimpleFIN account, then refresh.";

// Counts a refresh before it asks, so that a limit holds for everybody and for
// requests that fail as well.
async function spend(
	io: Io,
	where: SQL | undefined,
	asked: number,
	manual: boolean,
) {
	await io.db.transaction(async (tx) => {
		const [feed] = await tx
			.select({
				requests: bankFeed.requests,
				through: bankFeed.through,
				syncedAt: bankFeed.syncedAt,
			})
			.from(bankFeed)
			.where(where)
			.for("update");
		if (!feed) throw new AccountingError(unavailable);
		const limits = io.limits ?? feedLimits;
		const use = feedUse(feed.requests, daysLeft(feed), Date.now(), limits);
		if (use.used + asked > limits.provider || (manual && use.next))
			throw new AccountingError(
				`The bank feed was asked ${use.manual} times by hand and ${use.used} times in all in the last day, and the provider limits this. ${manual ? `Ask again ${use.next ? `after ${use.next.toLocaleTimeString("en-US", { timeZone: await zoneOf(tx), hour: "numeric", minute: "2-digit" })}` : "later"}. ` : ""}The feed refreshes by itself every morning.`,
			);
		const day = Date.now() - 86400000;
		const automatic = feed.requests.filter((one) => !one.manual).at(-1);
		await tx
			.update(bankFeed)
			.set({
				requests: [
					...feed.requests.filter(
						(one) => Date.parse(one.at) > day || (manual && one === automatic),
					),
					{ at: new Date().toISOString(), manual, asked },
				],
			})
			.where(where);
	});
}
const zoneOf = async (tx: Pick<Tx, "select">) =>
	(await tx.select({ zone: association.timezone }).from(association))[0]?.zone;

/** What somebody types to take the connection away: an account it fills. */
async function confirmation(
	tx: Pick<Tx, "select">,
	allowed: SQL<boolean>,
	mapped: Record<string, string>,
) {
	const ids = Object.values(mapped);
	const [account] = ids.length
		? await tx
				.select({ name: ledgerAccounts.name })
				.from(bankAccounts)
				.innerJoin(
					ledgerAccounts,
					eq(ledgerAccounts.id, bankAccounts.accountId),
				)
				.where(and(allowed, inArray(bankAccounts.id, ids)))
				.orderBy(ledgerAccounts.code)
				.limit(1)
		: [];
	return account?.name ?? "Disconnect";
}
const sameName = (a: string, b: string) => plainText(a) === plainText(b);

/** Whether the feed works, for everybody who sees the books. */
export async function feedHealth(
	tx: Pick<Tx, "select">,
	view: SQL<boolean>,
): Promise<{
	state: keyof typeof feedStates | "behind";
	at: Date | null;
} | null> {
	const [feed] = await tx
		.select({
			failure: bankFeed.failure,
			notices: bankFeed.notices,
			at: bankFeed.syncedAt,
			through: bankFeed.through,
			mapped: bankFeed.mapped,
		})
		.from(bankFeed)
		.where(view);
	if (!feed) return null;
	const state = feedState(feed.failure, feed.notices);
	return {
		state: state === "working" && behindBy(feed.through) ? "behind" : state,
		at: feed.at,
	};
}

export async function feedStatus(actor: Actor, database: Io["db"] = db) {
	const allowed = modify(actor);
	const [found] = await database
		.select({ feed: bankFeed, manage: can(actor, "access.manage") })
		.from(bankFeed)
		.where(allowed);
	if (!found) return null;
	const { feed, manage } = found;
	let choices: Omit<Known, "remote" | "connection">[] = [];
	let failure = feed.failure;
	let notices = feed.notices;
	try {
		choices = open(feed.encrypted).accounts.map(
			({ remote: _remote, connection: _connection, ...shown }) => shown,
		);
	} catch {
		failure = "reconnect";
		notices = [{ text: unreadableText, atBank: false }];
	}
	if (failure && !notices.length)
		notices = [
			{
				text: failure === "reconnect" ? reconnectText : unavailableText,
				atBank: false,
			},
		];
	const legacy = !Object.keys(feed.progress).length;
	return {
		id: feed.id,
		choices: choices.map((choice) => ({
			...choice,
			through: legacy
				? feed.mapped[choice.key]
					? feed.through
					: null
				: feed.progress[choice.key]
					? new Date(feed.progress[choice.key])
					: null,
		})),
		mapped: feed.mapped,
		daily: feed.daily,
		startedOn: feed.startedOn,
		through: feed.through,
		syncedAt: feed.syncedAt,
		failure,
		notices,
		stale: behindBy(feed.syncedAt) || behindBy(feed.through),
		use: feedUse(feed.requests, daysLeft(feed)),
		// Taking the connection away asks for more than the right to correct.
		manage,
		confirm: await confirmation(database, allowed, feed.mapped),
	};
}

/** What the person should do with the setup token after a failed claim. */
const claimTexts: Record<ClaimFailed["token"], string> = {
	unused:
		"This is not a SimpleFIN setup token. Nothing was sent, so the token still works. Copy the whole token and try again.",
	refused:
		"SimpleFIN refused this setup token. It was used before or never existed. Create a new one. If nobody here used it, disable it in your SimpleFIN account, because somebody else may have.",
	unknown:
		"SimpleFIN did not answer, so this setup token may already be used. Try the same token once more. If it is refused then, create a new one.",
	spent:
		"SimpleFIN accepted the setup token, but its answer could not be used. The token works only once. Create a new one.",
};

const manageText =
	"Taking the connection away needs the right to manage access.";
async function manages(tx: Pick<Tx, "select">, actor: Actor) {
	const [held] = await tx
		.select({ id: association.singleton })
		.from(association)
		.where(can(actor, "access.manage"));
	return !!held;
}

async function connect(
	actor: Actor,
	allowed: SQL<boolean>,
	input: Extract<FeedAction, { operation: "connect" }>,
	io: Io,
	signal: AbortSignal,
) {
	if (Date.parse(input.startedOn) > Date.now() + 86400000)
		throw new AccountingError("Choose a start date no later than today.");
	// Everything that can refuse comes before the claim, which uses the token up.
	const [current] = await io.db
		.select({
			id: bankFeed.id,
			failure: bankFeed.failure,
			syncedAt: bankFeed.syncedAt,
		})
		.from(bankFeed)
		.where(allowed);
	if ((current?.id ?? null) !== input.connectionId)
		throw new AccountingError(unavailable);
	// Replacing a connection that works takes it away as well.
	if (
		current?.syncedAt &&
		current.failure !== "reconnect" &&
		!(await manages(io.db, actor))
	)
		throw new AccountingError(manageText);
	let access: string;
	try {
		access = await io.provider.claim(input.setup, signal);
	} catch (error) {
		if (error instanceof ClaimFailed)
			throw new AccountingError(claimTexts[error.token]);
		throw error;
	}
	const encrypted = seal({ access, accounts: [] });
	// The accounts are read after this, as a step of its own.
	const store = () =>
		io.db.transaction(async (tx) => {
			const {
				rows: [row],
			} = await tx.execute<{ id: string }>(sql`
 insert into ${bankFeed} (actor_id,office_id,encrypted,started_on)
 select ${actor.userId},${actor.officeId ?? null},${encrypted},${input.startedOn} where ${allowed}
 on conflict (singleton) do update set id=excluded.id,encrypted=excluded.encrypted,actor_id=excluded.actor_id,
 office_id=excluded.office_id,started_on=excluded.started_on,mapped='{}',daily=false,through=null,progress='{}',
 notices='[]',synced_at=null,failure=null,lease_id=null,leased_until=null,created_at=now() where ${allowed} returning id`);
			if (!row)
				throw new AccountingError(
					"Your access changed while SimpleFIN answered. The setup token is used up.",
				);
			await logChange(tx, actor, "feed", row.id, "connect");
			return row.id;
		});
	return store().catch((error) => {
		if (error instanceof AccountingError) throw error;
		return store();
	});
}

// Keep each known account under its key, take its newest details, and add the
// accounts that are new.
function refreshed(known: Known[], read: ProviderAccount[], timezone: string) {
	const day = dayIn(timezone);
	const details = (account: ProviderAccount) => ({
		name: account.name,
		remote: account.id,
		connection: account.connection,
		institution: account.institution,
		...(account.balance
			? {
					cents: account.balance.cents,
					reportedOn: day(account.balance.at),
				}
			: {}),
	});
	const matched = new Map(
		known.map((item) => [item.key, findAccount(item, read)]),
	);
	const taken = new Set(matched.values());
	return [
		...known.map((item) => {
			const account = matched.get(item.key);
			return account ? { ...item, ...details(account) } : item;
		}),
		...read
			.filter((account) => !taken.has(account))
			.map((account) => ({ key: randomUUID(), ...details(account) })),
	];
}
// Two connections can use the same account ID.
function findAccount(known: Known, read: ProviderAccount[]) {
	const same = read.filter((account) => account.id === known.remote);
	return (
		same.find((account) => account.connection === known.connection) ??
		(same.length === 1 ? same[0] : undefined)
	);
}

const plain = (notices: ProviderNotice[], accounts: Known[]): FeedNotice[] =>
	notices.map(({ text, atBank, about }) => ({
		text,
		atBank,
		key:
			about !== "unknown" && about.length === 1
				? accounts.find((account) => account.remote === about[0])?.key
				: undefined,
	}));

/** What a failed reading means, as a state and a sentence. */
function described(error: unknown): { failure: FeedFailure; text: string } {
	if (error instanceof Reconnect)
		return {
			failure: "reconnect",
			text: error instanceof Unreadable ? unreadableText : reconnectText,
		};
	if (error instanceof PaymentNeeded)
		return { failure: "attention", text: paymentText };
	const limited =
		error instanceof ProviderError && error.kind === "rate_limited";
	return {
		failure: "unavailable",
		text: limited ? limitText : unavailableText,
	};
}

const told = {
	working: "",
	unavailable: "SimpleFIN did not answer.",
	attention:
		"SimpleFIN sent a message, or one account could not be read. Everything that did arrive is kept.",
	atBank:
		"The bank asks for something, such as a new sign-in. Until then some lines may be missing.",
	reconnect:
		"The stored connection no longer works. The daily refresh waits until somebody reconnects the feed.",
} satisfies Record<keyof typeof feedStates, string>;

// Save the state, and tell whoever manages the connection when it gets worse
// or says something new.
async function saveState(
	tx: Tx,
	held: SQL | undefined,
	state: { failure: FeedFailure | null; notices: FeedNotice[] },
	values: Partial<typeof bankFeed.$inferInsert>,
	send: Notify,
	byEmail: boolean,
) {
	const [before] = await tx.select().from(bankFeed).where(held).for("update");
	if (!before) return false;
	await tx
		.update(bankFeed)
		.set({ ...values, ...state })
		.where(held);
	const said = (notices: FeedNotice[]) =>
		notices
			.map((notice) => notice.text)
			.sort()
			.join("\n");
	if (
		state.failure &&
		state.failure !== "unavailable" &&
		(state.failure !== before.failure ||
			said(state.notices) !== said(before.notices))
	) {
		// Whoever saved the mapping may have left the office since.
		const owner = {
			userId: before.actorId,
			officeId: before.officeId ?? undefined,
		};
		const chose = (channel: Channel) =>
			wants(sql`${before.actorId}::text`, "accounting.bank-feed", channel);
		const [manages] = await tx
			.select({ app: chose("app"), email: chose("email") })
			.from(association)
			.where(
				and(
					canQueued(owner, "accounting.view"),
					canQueued(owner, "accounting.correct"),
				),
			);
		// The Bank screen shows the state to everybody who may see it.
		if (!manages?.app) return true;
		// It goes to a private address too and outlives access, so it names no
		// bank and quotes nothing the provider said.
		const shown = feedState(state.failure, state.notices);
		const input = {
			recipientId: before.actorId,
			type: "accounting.bank-feed",
			title: `Bank feed: ${feedStates[shown].toLowerCase()}`,
			body: `${told[shown]}\n\nOpen Accounting, then Setup and Bank accounts: ${env.APP_BASE_URL.replace(/\/$/, "")}/app/accounting?section=banks`,
		};
		// A message that cannot be sent must not undo the reading.
		await tx
			.transaction((part) => send(part, input, byEmail && manages.email))
			.catch((error) => report(error, "bank feed notification"));
	}
	return true;
}

async function readAccounts(
	allowed: SQL<boolean>,
	id: string,
	io: Io,
	signal: AbortSignal,
) {
	const [feed] = await io.db
		.select({ encrypted: bankFeed.encrypted, zone: association.timezone })
		.from(bankFeed)
		.innerJoin(association, allowed)
		.where(and(allowed, eq(bankFeed.id, id)));
	if (!feed) throw new AccountingError(unavailable);
	await spend(io, and(allowed, eq(bankFeed.id, id)), 1, true);
	// A sync that ran meanwhile knows at least as much.
	const same = and(
		allowed,
		eq(bankFeed.id, id),
		eq(bankFeed.encrypted, feed.encrypted),
	);
	try {
		const details = open(feed.encrypted);
		const read = await io.provider.accounts(details.access, signal);
		const accounts = refreshed(details.accounts, read.accounts, feed.zone);
		const notices = plain(read.notices, accounts);
		if (!accounts.length && !notices.length)
			notices.push({
				text: "SimpleFIN lists no account in US dollars yet. Add the bank in your SimpleFIN account, then read the accounts again.",
				atBank: false,
			});
		await io.db.transaction((tx) =>
			saveState(
				tx,
				same,
				{ failure: notices.length ? "attention" : null, notices },
				{ encrypted: seal({ access: details.access, accounts }) },
				io.send,
				false,
			),
		);
	} catch (error) {
		const { failure, text } = described(error);
		await io.db.transaction((tx) =>
			saveState(
				tx,
				same,
				{ failure, notices: [{ text, atBank: false }] },
				{},
				io.send,
				false,
			),
		);
		throw new AccountingError(text);
	}
}

async function map(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	current: typeof bankFeed.$inferSelect,
	input: Extract<FeedAction, { operation: "map" }>,
) {
	const keys = Object.keys(input.mapped);
	const values = Object.values(input.mapped);
	let choices: Known[];
	try {
		choices = open(current.encrypted).accounts;
	} catch {
		throw new AccountingError(unreadableText);
	}
	const banks = await tx.select().from(bankAccounts).where(allowed);
	if (
		!keys.length ||
		keys.some((key) => !choices.some((choice) => choice.key === key)) ||
		new Set(values).size !== values.length ||
		values.some((id) => !banks.some((bank) => bank.id === id))
	)
		throw new AccountingError(
			"Choose a different bank register for each mapped account.",
		);
	// An account that keeps its register goes on where it was. The others start
	// from the first day again.
	const legacy = !Object.keys(current.progress).length;
	const progress = Object.fromEntries(
		keys.flatMap((key) => {
			const read = legacy
				? current.through?.toISOString()
				: current.progress[key];
			return read && current.mapped[key] === input.mapped[key]
				? [[key, read]]
				: [];
		}),
	);
	const complete = keys.every((key) => progress[key]);
	const [row] = await tx
		.update(bankFeed)
		.set({
			id: randomUUID(),
			mapped: input.mapped,
			daily: input.daily,
			actorId: actor.userId,
			officeId: actor.officeId ?? null,
			leaseId: null,
			leasedUntil: null,
			progress,
			through: complete ? earliest(progress) : null,
			...(complete ? {} : { syncedAt: null }),
		})
		.where(and(allowed, eq(bankFeed.id, current.id)))
		.returning({ id: bankFeed.id });
	// The person just said which account this is. Remember what identifies it,
	// for the next connection, unless the register already says.
	for (const [key, bankId] of Object.entries(input.mapped)) {
		const choice = choices.find((item) => item.key === key);
		await tx
			.update(bankAccounts)
			.set({
				institution: sql`coalesce(${bankAccounts.institution},${choice?.institution ?? null})`,
				lastDigits: sql`coalesce(${bankAccounts.lastDigits},${nameDigits(choice?.name ?? "") ?? null})`,
			})
			.where(and(allowed, eq(bankAccounts.id, bankId)));
	}
	return row?.id;
}
const earliest = (progress: Record<string, string>) =>
	new Date(Math.min(...Object.values(progress).map((at) => Date.parse(at))));

export async function configureFeed(
	actor: Actor,
	input: FeedAction,
	io: Io = live(),
): Promise<{ updated: true; note?: string; behind?: boolean }> {
	const asked = actor;
	actor = under(actor, "accounting.correct");
	const allowed = modify(actor);
	const signal = AbortSignal.timeout(30000);
	if (input.operation === "sync")
		return sync(actor, allowed, input.connectionId, false, io, signal);
	const [access] = await io.db
		.select({ id: association.singleton })
		.from(association)
		.where(allowed);
	if (!access) throw new AccountingError(unavailable);
	if (input.operation === "connect") {
		const id = await connect(asked, allowed, input, io, signal);
		try {
			await readAccounts(allowed, id, io, signal);
		} catch (error) {
			if (!(error instanceof AccountingError)) report(error, "bank feed");
			return {
				updated: true,
				note: "Connected, and the access is saved. The accounts could not be read yet. Choose Read accounts to try again. You do not need a new setup token.",
			};
		}
		return { updated: true };
	}
	if (input.operation === "read") {
		await readAccounts(allowed, input.connectionId, io, signal);
		return { updated: true };
	}
	return io.db.transaction(async (tx) => {
		const [permit] = await tx
			.select({ id: association.singleton })
			.from(association)
			.where(allowed)
			.for("update");
		if (!permit) throw new AccountingError(unavailable);
		const [current] = await tx
			.select()
			.from(bankFeed)
			.where(and(allowed, eq(bankFeed.id, input.connectionId)))
			.for("update");
		if (!current) throw new AccountingError(unavailable);
		let id: string | undefined;
		if (input.operation === "map")
			id = await map(tx, actor, allowed, current, input);
		else if (input.operation === "trim") {
			await trim(tx, actor, allowed, current.startedOn, input.transactionIds);
			id = current.id;
		} else {
			if (!(await manages(tx, asked))) throw new AccountingError(manageText);
			if (
				!sameName(
					input.confirmation,
					await confirmation(tx, allowed, current.mapped),
				)
			)
				throw new AccountingError(confirmText);
			const [row] = await tx
				.delete(bankFeed)
				.where(and(allowed, eq(bankFeed.id, current.id)))
				.returning({ id: bankFeed.id });
			id = row?.id;
		}
		if (!id) throw new AccountingError(unavailable);
		await logChange(
			tx,
			actor,
			"feed",
			id,
			input.operation,
			input.operation === "trim"
				? { lines: new Set(input.transactionIds).size }
				: undefined,
		);
		return { updated: true };
	});
}

async function trim(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	startedOn: string,
	ids: string[],
) {
	const chosen = [...new Set(ids)];
	const reason = `Before the first day of the bank feed, ${startedOn}.`;
	const changed = await tx
		.update(bankTransactions)
		.set({
			resolution: "excluded",
			reason,
			decidedBy: actor.userId,
			decidedAt: new Date(),
		})
		.where(
			and(
				allowed,
				inArray(bankTransactions.id, chosen),
				earlyLine(sql`${startedOn}::date`),
			),
		)
		.returning({ id: bankTransactions.id });
	// All of what the person saw, or nothing.
	if (changed.length !== chosen.length)
		throw new AccountingError(
			"A chosen line was used or changed meanwhile. Nothing was set aside. Refresh and choose again.",
		);
	for (const { id } of changed)
		await logChange(tx, actor, "transaction", id, "dismiss", {
			as: "excluded",
			candidateId: null,
			reason,
		});
}

// Read at most a month at a time, and the last week again, because banks post
// late.
const spanDays = 30;
const overlapDays = 7;
const day = 86400000;

// The bank lines of one account. Nothing to add and nothing waiting to post
// leaves no trace in the source history.
async function importFeed(
	tx: Tx,
	actor: JobActor,
	allowed: SQL<boolean>,
	{
		bankId,
		remote,
		lines,
	}: { bankId: string; remote: string; lines: StatementLine[] },
	window?: { from: string; to: string },
) {
	if (!lines.length) {
		const [waiting] = await tx
			.select({ id: bankTransactions.id })
			.from(bankTransactions)
			.where(
				and(
					allowed,
					eq(bankTransactions.bankId, bankId),
					bankTransactions.pending,
					isNull(bankTransactions.resolution),
				),
			)
			.limit(1);
		if (!waiting) return;
	}
	await importStatement(tx, actor, allowed, {
		bankId,
		lines,
		window,
		format: "feed",
		byteCount: 0,
		digest: createHash("sha256")
			.update(JSON.stringify(["feed", remote, lines]))
			.digest("hex"),
	});
}

async function sync(
	actor: JobActor,
	allowed: SQL<boolean>,
	id: string,
	byEmail: boolean,
	io: Io,
	signal: AbortSignal,
): Promise<{ updated: true; note?: string; behind: boolean }> {
	const leaseId = randomUUID();
	const [feed] = await io.db
		.update(bankFeed)
		.set({ leaseId, leasedUntil: sql`now()+interval '90 seconds'` })
		.where(
			and(
				allowed,
				eq(bankFeed.id, id),
				or(isNull(bankFeed.leasedUntil), sql`${bankFeed.leasedUntil}<now()`),
			),
		)
		.returning();
	if (!feed)
		throw new AccountingError("Sync already in progress or access changed.");
	const held = and(allowed, eq(bankFeed.id, id), eq(bankFeed.leaseId, leaseId));
	const release = { leaseId: null, leasedUntil: null };
	try {
		const details = open(feed.encrypted);
		const targets = Object.entries(feed.mapped);
		if (!targets.length)
			throw new AccountingError("Choose a register for an account first.");
		const [zone] = await io.db
			.select({ timezone: association.timezone })
			.from(association)
			.where(allowed);
		if (!zone) throw new AccountingError(unavailable);
		const today = dayIn(zone.timezone);
		// A line that is still pending is asked for again, however old it is, so
		// that it is known when it posts or disappears.
		const now = Date.now();
		const pending = await io.db
			.select({
				bankId: bankTransactions.bankId,
				since: min(bankTransactions.occurredOn),
			})
			.from(bankTransactions)
			.where(
				and(
					allowed,
					bankTransactions.pending,
					isNull(bankTransactions.resolution),
					sql`${bankTransactions.occurredOn}>${today(new Date(now - (spanDays - 1) * day))}::date`,
				),
			)
			.groupBy(bankTransactions.bankId);
		// Accounts that were read equally far share one request.
		const legacy = !Object.keys(feed.progress).length;
		const groups = new Map<string, [string, string][]>();
		for (const [key, bankId] of targets) {
			const read = legacy ? feed.through?.toISOString() : feed.progress[key];
			const days = [
				read && plusDays(today(new Date(read)), -overlapDays),
				read && pending.find((row) => row.bankId === bankId)?.since,
			].filter((value): value is string => !!value);
			const from = days.sort()[0] ?? feed.startedOn;
			const [, start] = [from, feed.startedOn].sort();
			groups.set(start, [...(groups.get(start) ?? []), [key, bankId]]);
		}
		await spend(io, held, groups.size, !byEmail);
		const readings: {
			from: string;
			start: number;
			end: number;
			targets: [string, string][];
			answer: Awaited<ReturnType<Provider["accounts"]>>;
		}[] = [];
		let failed: unknown;
		for (const [from, members] of groups) {
			const {
				rows: [{ start }],
			} = await io.db.execute<{ start: string }>(
				sql`select extract(epoch from (${from}::date::timestamp at time zone ${zone.timezone}::text))::bigint as start`,
			);
			const range = {
				start: Number(start),
				end: Math.min(
					Math.floor(now / 1000) + 1,
					Number(start) + spanDays * 86400,
				),
			};
			if (range.end <= range.start) continue;
			try {
				const answer = await io.provider.accounts(
					details.access,
					signal,
					range,
				);
				readings.push({ from, ...range, targets: members, answer });
			} catch (error) {
				if (error instanceof Reconnect || error instanceof PaymentNeeded)
					throw error;
				failed = error;
			}
		}
		if (!readings.length && failed) throw failed;
		signal.throwIfAborted();
		return await io.db.transaction(async (tx) => {
			const [active] = await tx
				.select({ id: bankFeed.id })
				.from(bankFeed)
				.where(held)
				.for("update");
			if (!active) throw new AccountingError(unavailable);
			let accounts = details.accounts;
			const notices: FeedNotice[] = [];
			const progress: Record<string, string> = legacy
				? Object.fromEntries(
						targets.flatMap(([key]) =>
							feed.through ? [[key, feed.through.toISOString()]] : [],
						),
					)
				: { ...feed.progress };
			const counts = { lines: 0, aside: 0, outside: 0, failed: 0 };
			for (const { from, start, end, targets, answer } of readings) {
				accounts = refreshed(accounts, answer.accounts, zone.timezone);
				for (const notice of plain(answer.notices, accounts))
					if (!notices.some((other) => other.text === notice.text))
						notices.push(notice);
				const to = today(new Date((end - 1) * 1000));
				const current = end >= Math.floor(now / 1000);
				for (const [key, bankId] of targets) {
					signal.throwIfAborted();
					const known = accounts.find((account) => account.key === key);
					const account = known && findAccount(known, answer.accounts);
					const about = (notice: ProviderNotice) =>
						notice.about !== "unknown" &&
						!!known &&
						notice.about.includes(known.remote);
					if (!known || !account) {
						if (!answer.notices.length)
							notices.push({
								key,
								atBank: false,
								text:
									known && answer.unreadable.includes(known.remote)
										? `The answer for “${known.name}” could not be read. The other accounts are not affected.`
										: `SimpleFIN no longer lists “${known?.name ?? "an account"}”. Check it in your SimpleFIN account, then read the accounts again.`,
							});
						continue;
					}
					const { lines, aside, outside } = observations(
						account,
						zone.timezone,
						{ start, end },
					);
					// Only an answer without a complaint proves that a line is gone.
					const complete = !answer.notices.some(
						(notice) => notice.about === "unknown" || about(notice),
					);
					try {
						await tx.transaction(async (part) => {
							await importFeed(
								part,
								actor,
								allowed,
								{ bankId, remote: known.remote, lines },
								complete ? { from, to } : undefined,
							);
							await saveExceptions(part, allowed, bankId, lines, aside);
							if (account.balance)
								await part.execute(sql`
 insert into ${bankBalances} (bank_id,cents,reported_at)
 select ${bankId},${account.balance.cents},${account.balance.at.toISOString()}::timestamptz where ${allowed}
 on conflict (bank_id,reported_at) do update set cents=excluded.cents`);
						});
					} catch (error) {
						if (!(error instanceof AccountingError))
							report(error, "bank feed account");
						counts.failed += 1;
						notices.push({
							key,
							atBank: false,
							text: `The lines of “${known.name}” could not be saved. The other accounts are not affected, and the next refresh tries again.`,
						});
						continue;
					}
					counts.lines += lines.length;
					counts.aside += aside.length;
					counts.outside += outside;
					// An account the provider complains about stays where it was, so that
					// its missing days are asked for again. If it does not say which one
					// it means, the last three weeks are.
					if (answer.notices.some(about)) continue;
					const reached =
						complete || !current ? end * 1000 : end * 1000 - 21 * day;
					progress[key] = new Date(
						Math.max(reached, Date.parse(progress[key] ?? "") || 0),
					).toISOString();
				}
			}
			signal.throwIfAborted();
			if (failed) notices.push({ text: described(failed).text, atBank: false });
			const all = targets.every(([key]) => progress[key]);
			const saved = await saveState(
				tx,
				held,
				{
					failure: failed ? "unavailable" : notices.length ? "attention" : null,
					notices,
				},
				{
					...release,
					encrypted: seal({ access: details.access, accounts }),
					syncedAt: new Date(),
					progress,
					through: all ? earliest(progress) : null,
				},
				io.send,
				byEmail,
			);
			if (!saved) throw new AccountingError(unavailable);
			await logChange(tx, actor, "feed", id, "sync", counts);
			return {
				updated: true,
				behind:
					!notices.length &&
					readings.some(({ end }) => end < Math.floor(now / 1000)),
				note: notices.length
					? `Refresh complete. ${notices.map((notice) => notice.text).join(" ")}`
					: undefined,
			};
		});
	} catch (error) {
		// A refusal of ours, such as changed access, says nothing about the feed.
		if (error instanceof AccountingError) {
			await io.db.update(bankFeed).set(release).where(held);
			throw error;
		}
		const { failure, text } = described(error);
		if (failure === "unavailable" && !(error instanceof ProviderError))
			report(error, "bank feed");
		await io.db.transaction((tx) =>
			saveState(
				tx,
				held,
				{ failure, notices: [{ text, atBank: false }] },
				release,
				io.send,
				byEmail,
			),
		);
		throw failure === "unavailable"
			? new AccountingError(text)
			: new FeedWaits(text);
	}
}

export async function scheduledSync(signal: AbortSignal, io: Io = live()) {
	const [owner] = await io.db
		.select({
			id: bankFeed.id,
			userId: bankFeed.actorId,
			officeId: bankFeed.officeId,
		})
		.from(bankFeed)
		.where(eq(bankFeed.daily, true));
	if (!owner) return { updated: false };
	const actor = { userId: owner.userId, officeId: owner.officeId ?? undefined };
	const allowed = sql<boolean>`${canQueued(actor, "accounting.view")} and ${canQueued(actor, "accounting.correct")}`;
	try {
		// A new connection reads a month at a time until it has caught up.
		for (let left = 6; left > 0 && !signal.aborted; left--)
			if (!(await sync(actor, allowed, owner.id, true, io, signal)).behind)
				break;
		return { updated: true };
	} catch (error) {
		// The state is saved and the person was told. The job itself did its work.
		if (error instanceof FeedWaits) return { updated: false };
		throw error;
	}
}
