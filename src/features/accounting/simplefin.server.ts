import {
	createCipheriv,
	createDecipheriv,
	createHash,
	hkdfSync,
	randomBytes,
	randomUUID,
} from "node:crypto";
import { and, eq, isNull, or, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "#/db";
import { association } from "#/db/schema";
import { env } from "#/env";
import {
	type Actor,
	canQueued,
	type JobActor,
	under,
} from "#/features/access/access-sql.server";
import { logChange, modify, unavailable } from "./finance.server";
import { bankAccounts, bankFeed } from "./finance-schema";
import { AccountingError } from "./setup.server";
import type { FeedAction } from "./simplefin";
import { bridge, observations, Reconnect } from "./simplefin-client.server";
import { importStatement } from "./statement-store.server";

const connection = z.strictObject({
	access: z.string(),
	accounts: z.array(
		z.strictObject({ key: z.uuid(), name: z.string(), remote: z.string() }),
	),
});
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
function seal(data: z.infer<typeof connection>) {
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
		throw new Reconnect();
	}
}

export async function feedStatus(actor: Actor) {
	const [feed] = await db.select().from(bankFeed).where(modify(actor));
	if (!feed) return null;
	let choices: { key: string; name: string }[] = [];
	let failure = feed.failure;
	try {
		choices = open(feed.encrypted).accounts.map(({ key, name }) => ({
			key,
			name,
		}));
	} catch {
		failure = "reconnect";
	}
	return {
		id: feed.id,
		choices,
		mapped: feed.mapped,
		daily: feed.daily,
		startedOn: feed.startedOn,
		through: feed.through,
		syncedAt: feed.syncedAt,
		failure,
		stale:
			!feed.syncedAt ||
			Date.now() - feed.syncedAt.getTime() > 48 * 3600000 ||
			!feed.through ||
			Date.now() - feed.through.getTime() > 48 * 3600000,
	};
}

export async function configureFeed(
	actor: Actor,
	input: FeedAction,
	provider = bridge(),
) {
	actor = under(actor, "accounting.correct");
	const allowed = modify(actor);
	if (input.operation === "sync")
		return sync(
			actor,
			allowed,
			input.connectionId,
			provider,
			AbortSignal.timeout(30000),
		);
	const [access] = await db
		.select({ id: association.singleton })
		.from(association)
		.where(allowed);
	if (!access) throw new AccountingError(unavailable);
	let encrypted: string | undefined;
	if (input.operation === "connect") {
		if (Date.parse(input.startedOn) > Date.now() + 86400000)
			throw new AccountingError("Choose a start date no later than today.");
		const signal = AbortSignal.timeout(30000);
		try {
			const url = await provider.claim(input.setup, signal);
			const accounts = await provider.accounts(url, signal);
			if (!accounts.length) throw new Error();
			encrypted = seal({
				access: url,
				accounts: accounts.map(({ id, name }) => ({
					key: randomUUID(),
					remote: id,
					name,
				})),
			});
		} catch {
			throw new AccountingError(
				"Connection unavailable. Check coverage and use a new setup token.",
			);
		}
	}
	return db.transaction(async (tx) => {
		const [permit] = await tx
			.select({ id: association.singleton })
			.from(association)
			.where(allowed)
			.for("update");
		if (!permit) throw new AccountingError(unavailable);
		const [current] = await tx
			.select()
			.from(bankFeed)
			.where(allowed)
			.for("update");
		if ((current?.id ?? null) !== input.connectionId)
			throw new AccountingError(unavailable);
		let id = current?.id;
		if (input.operation === "connect" && encrypted) {
			const {
				rows: [row],
			} = await tx.execute<{ id: string }>(sql`
 insert into ${bankFeed} (actor_id,office_id,encrypted,started_on)
 select ${actor.userId},${actor.officeId ?? null},${encrypted},${input.startedOn} where ${allowed}
 on conflict (singleton) do update set id=excluded.id,encrypted=excluded.encrypted,actor_id=excluded.actor_id,
 office_id=excluded.office_id,started_on=excluded.started_on,mapped='{}',daily=false,through=null,
 synced_at=null,failure=null,lease_id=null,leased_until=null,created_at=now() where ${allowed} returning id`);
			id = row?.id;
		} else if (current && input.operation === "map") {
			const keys = Object.keys(input.mapped);
			const values = Object.values(input.mapped);
			const choices = open(current.encrypted).accounts;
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
			const changed =
				JSON.stringify(current.mapped, Object.keys(current.mapped).sort()) !==
				JSON.stringify(input.mapped, keys.sort());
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
					...(changed ? { through: null, syncedAt: null } : {}),
				})
				.where(and(allowed, eq(bankFeed.id, current.id)))
				.returning({ id: bankFeed.id });
			id = row?.id;
		} else if (current && input.operation === "disconnect") {
			const [row] = await tx
				.delete(bankFeed)
				.where(and(allowed, eq(bankFeed.id, current.id)))
				.returning({ id: bankFeed.id });
			id = row?.id;
		}
		if (!id) throw new AccountingError(unavailable);
		await logChange(tx, actor, "feed", id, input.operation);
		return { updated: true };
	});
}

const day = 86400;
async function sync(
	actor: JobActor,
	allowed: SQL<boolean>,
	id: string,
	provider: ReturnType<typeof bridge>,
	signal: AbortSignal,
) {
	const leaseId = randomUUID();
	const [feed] = await db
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
	try {
		const [zone] = await db
			.select({
				timezone: association.timezone,
				start: sql<number>`extract(epoch from (${feed.startedOn}::date::timestamp at time zone ${association.timezone}))::bigint`,
			})
			.from(association)
			.where(allowed);
		if (!zone) throw new Error();
		const details = open(feed.encrypted);
		const targets = Object.entries(feed.mapped);
		if (!targets.length) throw new Reconnect();
		// Read at most one month per sync. Re-read a week to catch pending settlements.
		const start = Math.max(
			Number(zone.start),
			feed.through ? Math.floor(feed.through.getTime() / 1000) - 7 * day : 0,
		);
		const end = Math.min(Math.floor(Date.now() / 1000) + 1, start + 30 * day);
		if (end <= start) throw new Error();
		const accounts = await provider.accounts(details.access, signal, {
			start,
			end,
		});
		signal.throwIfAborted();
		const batches = targets.map(([key, bankId]) => {
			const remote = details.accounts.find(
				(choice) => choice.key === key,
			)?.remote;
			const account = accounts.find((row) => row.id === remote);
			if (!account) throw new Reconnect();
			const lines = observations(account, zone.timezone);
			const digest = createHash("sha256")
				.update(JSON.stringify(["feed", remote, lines]))
				.digest("hex");
			return { bankId, lines, digest };
		});
		return await db.transaction(async (tx) => {
			const [active] = await tx
				.select({ id: bankFeed.id })
				.from(bankFeed)
				.where(held)
				.for("update");
			if (!active) throw new Error();
			for (const batch of batches) {
				signal.throwIfAborted();
				if (batch.lines.length)
					await importStatement(tx, actor, allowed, {
						...batch,
						format: "feed",
						byteCount: 0,
					});
			}
			signal.throwIfAborted();
			const [updated] = await tx
				.update(bankFeed)
				.set({
					failure: null,
					leaseId: null,
					leasedUntil: null,
					syncedAt: new Date(),
					through: new Date(end * 1000),
				})
				.where(held)
				.returning({ id: bankFeed.id });
			if (!updated) throw new Error();
			await logChange(tx, actor, "feed", id, "sync");
			return { updated: true };
		});
	} catch (error) {
		await db
			.update(bankFeed)
			.set({
				leaseId: null,
				leasedUntil: null,
				failure: error instanceof Reconnect ? "reconnect" : "unavailable",
			})
			.where(held);
		throw new AccountingError(
			error instanceof Reconnect
				? "Reconnect the feed and check the account mapping."
				: "Feed unavailable. Try again later.",
		);
	}
}

export async function scheduledSync(signal: AbortSignal, provider = bridge()) {
	const [owner] = await db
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
	return sync(actor, allowed, owner.id, provider, signal);
}
