// The billing cycle runs by itself under the settings that the association
// entered: a reminder before installments fall due, and on the cycle day a
// statement for each home, by email or in one print pack. A person prints and
// mails the pack, and nothing else waits for anybody.
import {
	and,
	asc,
	desc,
	eq,
	gt,
	inArray,
	isNull,
	max,
	ne,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import { db } from "#/db";
import { association, people } from "#/db/schema";
import { env } from "#/env";
import {
	appendAuditEvent,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import type { EmailMessage } from "#/integrations/email/email.server";
import { getApplicationEmail, neverTaken } from "#/lib/email.server";
import { type Letter, renderLetters } from "#/lib/letter.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { type Actor, enrolled } from "../access/access-sql.server";
import { holders, type Notify, notify } from "../access/review.server";
import { formatAmount } from "../accounting/journal";
import { auditedBy, type Poster } from "../accounting/poster.server";
import { wants } from "../notifications/choices.server";
import { discard, type Item, withheldAmong } from "../outbound/gate.server";
import { merchantConfig } from "../payments/authorization.server";
import { applyLateCharges, roll } from "../payments/collections.server";
import { merchantId } from "../payments/direct.server";
import { plusDays } from "../payments/model";
import { today as dayNow } from "../properties/access.server";
import { referenceFor } from "../references/references.server";
import { mailName, sentBy } from "../site/name.server";
import { type HomeAccount, homeAccounts } from "./accounts.server";
import {
	authorize,
	balances,
	policy as billingPolicy,
	hash,
	lockBilling,
	reachable,
	type Tx,
} from "./context.server";
import {
	asText,
	type CycleAction,
	type CycleData,
	type CycleKind,
	type CycleSettings,
	cycleAfter,
	cycleBlocks,
	cycleDue,
	cycleKinds,
	defaultMessages,
	fill,
	type ItemState,
	longDay,
	noCycle,
} from "./cycle";
import { owedNow, requireBilling, total } from "./model";
import {
	cycles,
	cycleItems as items,
	cyclePolicies as policies,
} from "./schema";

export const packs = createPrivateFiles(["billing-packs"]);
type Policy = typeof policies.$inferSelect;
type Database = typeof db;
/** The application, acting under the settings of the cycle. */
const cycleActor = (policy: Policy) => ({
	via: "policy" as const,
	rule: "cycle" as const,
	revision: policy.revision,
	userId: policy.actorId,
	officeId: policy.officeId ?? undefined,
});
const logCycle = (
	tx: Tx,
	actor: Poster,
	id: string,
	operation: string,
	metadata: Record<string, unknown> = {},
) =>
	appendAuditEvent(tx, {
		...auditedBy(actor, metadata),
		subject: createAuditSubject("billing_cycle", id),
		action: `billing.cycle.${operation}`,
	});
async function newest(tx: Pick<Tx, "select">) {
	const [row] = await tx
		.select()
		.from(policies)
		.orderBy(desc(policies.revision))
		.limit(1);
	return row;
}
export type Enqueue = (tx: Tx, id: string) => Promise<unknown>;
const enqueue: Enqueue = async (tx, id) => {
	const { sendJobInTransaction } = await import(
		"#/integrations/jobs/client.server"
	);
	return sendJobInTransaction(tx, "billing.send", { id });
};
const address = () => env.APP_BASE_URL.replace(/\/$/, "");

type Draft = {
	propertyId: string;
	personId: string | null;
	email: string | null;
	state: ItemState;
	data: CycleData;
	late: HomeAccount["late"];
};
/** Who gets what, if this went out now. */
async function draft(
	tx: Tx,
	allowed: SQL<boolean>,
	kind: CycleKind,
	day: string,
	settings: CycleSettings,
	sender: { name: string | null; remit: string | null; today: string },
): Promise<{ drafts: Draft[]; outside: number }> {
	const { accounts, outside } = await homeAccounts(tx, allowed);
	const terms = (await billingPolicy(tx, allowed))?.settings;
	const processor = await merchantConfig(tx, allowed);
	const online =
		processor?.merchant === merchantId() &&
		(processor.settings.card || processor.settings.us_bank_account);
	// An agreed plan or an open dispute is not reminded about.
	const spared = new Set(
		kind === "reminder"
			? (await roll(tx, allowed, sender.today)).list.flatMap((row) =>
					row.excluded && row.excluded !== "Historical balance" ? [row.id] : [],
				)
			: [],
	);
	const drafts = accounts.flatMap((home): Draft[] => {
		const dueThen = (parts: HomeAccount["payable"]) =>
			parts.filter((part) => part.dueOn === day && !spared.has(part.invoiceId));
		const asked =
			kind === "reminder"
				? dueThen(home.payable)
				: owedNow(home.payable, sender.today);
		if (kind === "reminder" ? !asked.length : false) return [];
		if (kind === "statement" && settings.homes !== "all" && home.balance <= 0)
			return [];
		// Credit goes to what is due first.
		const dates = [
			...new Set(
				asked.map((part) => (part.dueOn > sender.today ? part.dueOn : "")),
			),
		].sort();
		let credit = Math.max(0, home.credit);
		const parts = dates.flatMap((by) => {
			const cents = total(
				asked
					.filter((part) =>
						by ? part.dueOn === by : part.dueOn <= sender.today,
					)
					.map((part) => part.cents),
			);
			const left = Math.max(0, cents - credit);
			credit -= cents - left;
			return left ? [{ cents: left, by: by || null }] : [];
		});
		const due = total(parts.map((part) => part.cents));
		// Credit covers what falls due.
		if (kind === "reminder" && !due) return [];
		const person = home.recipient;
		const message = settings[kind] || defaultMessages[kind];
		const open =
			kind === "reminder"
				? home.open.flatMap((part) => {
						const left = asked.find(
							(one) =>
								one.invoiceId === part.invoiceId &&
								one.position === part.position,
						);
						return left ? [{ ...part, cents: left.cents }] : [];
					})
				: home.open;
		return [
			{
				propertyId: home.propertyId,
				personId: person?.id ?? null,
				email: home.emailOk ? (person?.email ?? null) : null,
				state: home.emailOk
					? "queued"
					: kind === "reminder" && !settings.post
						? "none"
						: person && home.postalOk
							? "print"
							: "unreachable",
				late: home.late,
				data: {
					association: sender.name ?? "",
					home: home.property,
					name: person?.name ?? "",
					address: person?.address ?? null,
					on: sender.today,
					message: fill(message, {
						home: home.property,
						association: sender.name ?? "",
						date: longDay(kind === "reminder" ? day : sender.today),
						amount: formatAmount(kind === "reminder" ? due : home.balance),
					}),
					since: kind === "reminder" ? null : home.since,
					opening: kind === "reminder" ? 0 : home.opening,
					lines: kind === "reminder" ? [] : home.lines,
					balance: home.balance,
					open,
					credit: Math.max(0, home.credit),
					processing: kind === "reminder" ? 0 : home.processing,
					due,
					parts,
					pay: [
						`${online ? "Online" : "Your account"}: ${address()}/app/resident#pay`,
						sender.remit &&
							`By check: ${sender.name}, ${sender.remit.replace(/\s*\n\s*/g, ", ")}`,
						terms?.instructions,
					]
						.filter(Boolean)
						.join("\n"),
					seen: kind === "reminder" ? undefined : home.seen,
				},
			},
		];
	});
	return { drafts, outside };
}

const titles = { statement: "Statement", reminder: "Payment reminder" };
export const letterOf = (
	kind: CycleKind,
	data: CycleData,
	remit: string,
): Letter => ({
	from: [data.association, ...remit.split("\n")],
	to: [data.name, ...(data.address ?? "").split("\n")].filter(Boolean),
	title: titles[kind],
	facts: [longDay(data.on), data.home],
	blocks: cycleBlocks(kind, data),
});

/** Everybody who may send bills, or those of them whom the settings name. */
async function askToPrint(
	tx: Tx,
	settings: CycleSettings,
	cycle: { id: string; kind: CycleKind; day: string },
	count: number,
	send: Notify,
) {
	const { rows } = await tx.execute<{ id: string; email: boolean }>(
		sql`select h.id, ${wants(sql`h.id`, "billing.print", "email")} as email from ${holders("accounting.send")} h
 where ${enrolled(sql`h.id`)} and ${wants(sql`h.id`, "billing.print", "app")} order by 1`,
	);
	const named = rows.filter((row) => settings.people.includes(row.id));
	const what =
		cycle.kind === "statement"
			? count === 1
				? "statement"
				: "statements"
			: count === 1
				? "reminder"
				: "reminders";
	for (const { id, email } of named.length ? named : rows)
		await send(
			tx,
			{
				recipientId: id,
				type: "billing.print",
				title: `${count} ${what} to print and mail for ${longDay(cycle.day)}`,
				body: [
					"They are in one file, in mailing order. Record the day you mailed them.",
					`Open the cycle: ${address()}/app/billing/${await referenceFor(tx, cycle.id)}`,
				].join("\n\n"),
			},
			email ? ["email"] : [],
		);
}

type Tools = { queue?: Enqueue; send?: Notify; files?: typeof packs };
/** Makes one cycle, once. A second run finds it and does nothing. */
async function make(
	tx: Tx,
	policy: Policy,
	kind: CycleKind,
	day: string,
	by: { actor: Actor; reason: string } | null,
	{ queue = enqueue, send = notify, files = packs }: Tools = {},
) {
	const actor = cycleActor(policy);
	const allowed = authorize(actor, "send");
	const sender = await lockBilling(tx, allowed);
	const [cycle] = await tx
		.insert(cycles)
		.values({
			kind,
			day,
			madeOn: sender.today,
			revision: policy.revision,
			actorId: by?.actor.userId,
			officeId: by?.actor.officeId,
			reason: by?.reason,
		})
		.onConflictDoNothing()
		.returning();
	if (!cycle) return null;
	const { drafts } = await draft(
		tx,
		allowed,
		kind,
		day,
		policy.settings,
		sender,
	);
	// The newer statement says it all, so one that still waits does not go out.
	if (kind === "statement" && drafts.length) {
		const old = await tx
			.update(items)
			.set({ state: "replaced" })
			.where(
				and(
					inArray(items.state, ["queued", "restricted", "print"]),
					inArray(
						items.propertyId,
						drafts.map((one) => one.propertyId),
					),
				),
			)
			.returning({ id: items.id });
		if (old.length)
			await discard(
				tx,
				"billing.cycle",
				sql.join(
					old.map((row) => sql`${row.id}`),
					sql`,`,
				),
				policy.actorId,
			);
	}
	const saved = drafts.length
		? await tx
				.insert(items)
				.values(
					drafts.map(({ late: _late, ...one }, position) => ({
						...one,
						cycleId: cycle.id,
						position,
					})),
				)
				.returning({ id: items.id, state: items.state })
		: [];
	const print = drafts.filter((one) => one.state === "print");
	// Charges since the statements before, also where those never arrived.
	const [last] = await tx
		.select({ on: max(cycles.madeOn) })
		.from(cycles)
		.where(and(eq(cycles.kind, "statement"), ne(cycles.id, cycle.id)));
	const late =
		kind === "statement"
			? drafts
					.flatMap((one) => one.late)
					.filter((bill) => !last.on || bill.issueDate > last.on)
			: [];
	let pack: { packKey: string; packHash: string; askedOn: string } | undefined;
	if (print.length) {
		const bytes = await renderLetters(
			print.map((one) => letterOf(kind, one.data, sender.remit ?? "")),
		);
		const packKey = files.createKey("billing-packs");
		await files.putObject(packKey, bytes);
		pack = { packKey, packHash: hash(bytes), askedOn: sender.today };
	}
	await tx
		.update(cycles)
		.set({
			...pack,
			lateCount: late.length,
			lateCents: total(late.map((bill) => bill.totalCents)),
		})
		.where(eq(cycles.id, cycle.id));
	for (const item of saved)
		if (item.state === "queued") await queue(tx, item.id);
	await logCycle(tx, by?.actor ?? actor, cycle.id, kind, {
		day,
		revision: policy.revision,
		email: saved.filter((item) => item.state === "queued").length,
		print: print.length,
	});
	if (print.length)
		await askToPrint(tx, policy.settings, cycle, print.length, send);
	return cycle.id;
}

async function lastDay(tx: Tx, kind: CycleKind) {
	const [row] = await tx
		.select({ day: sql<string | null>`max(${cycles.day})::text` })
		.from(cycles)
		.where(eq(cycles.kind, kind));
	return row.day;
}
const later = (a: string, b: string | null) => (b && b > a ? b : a);
/** The days that are due to go out today, or went by while nothing ran. */
async function dueNow(tx: Tx, policy: Policy) {
	const { settings, since } = policy;
	const allowed = authorize(cycleActor(policy), "view");
	const [now] = await tx
		.select({ today: sql<string>`${dayNow}::text` })
		.from(association)
		.where(allowed);
	requireBilling(now);
	const { dues, allDues } = await homeAccounts(tx, allowed);
	const statement = cycleDue(
		settings.on,
		later(since, await lastDay(tx, "statement")),
		now.today,
		allDues,
	);
	const made = await tx
		.select({ day: cycles.day })
		.from(cycles)
		.where(eq(cycles.kind, "reminder"));
	const { lead } = settings;
	const reminders = lead
		? dues.filter(
				(due) =>
					due > now.today &&
					plusDays(due, -lead) <= now.today &&
					plusDays(due, -lead) > since &&
					!made.some((row) => row.day === due),
			)
		: [];
	return { ...now, statement, reminders };
}

/** Runs what the settings ask for today. With nothing set, nothing happens. */
export async function runCycle(
	database: Database = db,
	tools: Tools = {},
	late = applyLateCharges,
) {
	const policy = await newest(database);
	if (!policy) return [];
	await resendLost(database);
	const { settings } = policy;
	const made: string[] = [];
	if (settings.on || settings.lead) {
		const due = await database.transaction((tx) => dueNow(tx, policy));
		// What is late by today is on the statement.
		if (due.statement) await late(undefined, database);
		for (const [kind, day] of [
			...due.reminders.map((day) => ["reminder", day] as const),
			...(due.statement ? [["statement", due.statement] as const] : []),
		]) {
			const id = await database.transaction((tx) =>
				make(tx, policy, kind, day, null, tools),
			);
			if (id) made.push(id);
		}
	}
	await remindToPrint(database, policy, tools.send);
	return made;
}

/** Asks again for a pack that nobody recorded as mailed. */
async function remindToPrint(
	database: Database,
	policy: Policy,
	send: Notify = notify,
) {
	const { again } = policy.settings;
	if (!again) return;
	await database.transaction(async (tx) => {
		const allowed = authorize(cycleActor(policy), "send");
		const { today } = await lockBilling(tx, allowed);
		const waiting = await tx
			.update(cycles)
			.set({ askedOn: today })
			.where(
				and(
					allowed,
					isNull(cycles.mailedOn),
					sql`${cycles.askedOn}<=${plusDays(today, -again)}::date`,
					// After the due date, a reminder of it is of no use to anybody.
					or(eq(cycles.kind, "statement"), gt(cycles.day, today)),
					sql`exists(select 1 from ${items} where ${items.cycleId}=${cycles.id} and ${items.state}='print')`,
				),
			)
			.returning();
		for (const cycle of waiting)
			await askToPrint(
				tx,
				policy.settings,
				cycle,
				await tx.$count(
					items,
					and(eq(items.cycleId, cycle.id), eq(items.state, "print")),
				),
				send,
			);
	});
}

type Send = (message: EmailMessage, item: Item) => Promise<{ outcome: string }>;
const smtp: Send = (message, item) =>
	getApplicationEmail().sendEmail(message, item);
/**
 * Sends one statement or reminder. Claiming it happens once, so repeated jobs
 * send one message, and an uncertain one is never sent again by itself.
 */
export async function sendItem(
	id: string,
	send: Send = smtp,
	database: Database = db,
) {
	const message = await database.transaction(async (tx) => {
		const [found] = await tx
			.select({ policy: policies, kind: cycles.kind, day: cycles.day })
			.from(items)
			.innerJoin(cycles, eq(cycles.id, items.cycleId))
			.innerJoin(policies, eq(policies.revision, cycles.revision))
			.where(and(eq(items.id, id), eq(items.state, "queued")));
		if (!found) return;
		const { kind, day } = found;
		const allowed = authorize(cycleActor(found.policy), "send");
		const { today } = await lockBilling(tx, allowed);
		const set = (state: ItemState, data?: CycleData) =>
			tx
				.update(items)
				.set({ state, data })
				.where(and(allowed, eq(items.id, id), eq(items.state, "queued")))
				.returning();
		const [item] = await set("uncertain");
		if (!item?.email || !item.personId) return;
		const stop = (state: ItemState) =>
			tx.update(items).set({ state }).where(eq(items.id, id));
		const [reached] = await tx
			.select({ id: people.id })
			.from(people)
			.where(
				and(
					allowed,
					eq(people.id, item.personId),
					reachable("email", item.email, item.propertyId),
				),
			);
		if (!reached) {
			await stop("rejected");
			return;
		}
		let { data } = item;
		if (kind === "reminder") {
			// Paid since it was queued, or too late to say that it will be due.
			const now = await balances(
				tx,
				allowed,
				data.open.map((part) => part.invoiceId),
			);
			const open = data.open.flatMap((part) => {
				const left = now.find((bill) => bill.id === part.invoiceId)?.voidEntryId
					? 0
					: (now.find((bill) => bill.id === part.invoiceId)?.installments[
							part.position
						]?.remaining ?? 0);
				return left > 0 ? [{ ...part, cents: Math.min(left, part.cents) }] : [];
			});
			const due = total(open.map((part) => part.cents)) - data.credit;
			if (due <= 0 || day < today) {
				await stop("settled");
				return;
			}
			data = {
				...data,
				open,
				due,
				parts: [{ cents: due, by: day > today ? day : null }],
			};
		}
		const name = await mailName(tx);
		return {
			subject: `${kind === "reminder" ? `Payment due ${longDay(day)}` : `Statement of ${longDay(data.on)}`} · ${name}`,
			text: [
				`${data.association}\n${titles[kind]} · ${longDay(data.on)} · ${data.home}`,
				asText(cycleBlocks(kind, data)),
				sentBy(name, "you are the billing contact of this home"),
			].join("\n\n"),
			to: [{ address: item.email }],
		};
	});
	if (!message) return;
	let state: ItemState = "uncertain";
	try {
		const { outcome } = await send(message, {
			kind: "billing.cycle",
			ref: id,
			database,
		});
		if (outcome === "held") state = "restricted";
		else if (outcome === "accepted" || outcome === "rejected") state = outcome;
	} catch (error) {
		if (neverTaken(error)) state = "rejected";
	}
	if (state !== "uncertain")
		await database
			.update(items)
			.set({ state, sentOn: state === "accepted" ? dayNow : null })
			.where(and(eq(items.id, id), eq(items.state, "uncertain")));
	return state;
}
/** Picks up emails whose job was lost. */
async function resendLost(database: Database) {
	const rows = await database
		.select({ id: items.id })
		.from(items)
		.where(
			and(
				eq(items.state, "queued"),
				sql`${items.createdAt}<now()-interval '30 minutes'`,
			),
		)
		.limit(50);
	for (const row of rows)
		await sendItem(row.id, smtp, database).catch(() => undefined);
}

/** The next day of each kind that the settings lead to. */
async function ahead(tx: Tx, allowed: SQL<boolean>, policy: Policy) {
	const [now] = await tx
		.select({ today: sql<string>`${dayNow}::text` })
		.from(association)
		.where(allowed);
	requireBilling(now);
	const { dues, allDues } = await homeAccounts(tx, allowed);
	const { settings, since } = policy;
	const { lead } = settings;
	const passed = await tx
		.select({ day: cycles.day })
		.from(cycles)
		.where(and(allowed, eq(cycles.kind, "reminder")));
	const due = lead
		? dues.find(
				(on) =>
					on > now.today &&
					plusDays(on, -lead) > since &&
					!passed.some((row) => row.day === on),
			)
		: undefined;
	return {
		today: now.today,
		// A day that is due and did not run yet is still the next one.
		statement: cycleAfter(
			settings.on,
			later(since, await lastDay(tx, "statement")),
			allDues,
		),
		reminder: due && lead ? { day: due, on: plusDays(due, -lead) } : null,
	};
}

export async function readCycles(
	actor: Actor,
	database: Pick<Database, "transaction"> = db,
) {
	return database.transaction(
		async (tx) => {
			const allowed = authorize(actor, "view");
			const [access] = await tx
				.select({
					send: authorize(actor, "send"),
					correct: authorize(actor, "correct"),
					name: association.displayName,
					remit: association.remittanceAddress,
					today: sql<string>`${dayNow}::text`,
				})
				.from(association)
				.where(allowed);
			requireBilling(access);
			const policy = await newest(tx);
			// Drizzle drops the table names of a query on one table.
			const count = (...states: ItemState[]) =>
				sql<number>`(select count(*)::int from billing_cycle_item item where item.cycle_id=billing_cycle.id and item.state=any(${sql.param(states)}::text[]))`;
			const rows = await tx
				.select({
					id: cycles.id,
					kind: cycles.kind,
					day: cycles.day,
					madeOn: cycles.madeOn,
					reason: cycles.reason,
					by: sql<
						string | null
					>`coalesce((select o.title from office o where o.id=billing_cycle.office_id),(select u.name from "user" u where u.id=billing_cycle.actor_id))`,
					lateCount: cycles.lateCount,
					lateCents: cycles.lateCents,
					pack: sql<boolean>`${cycles.packKey} is not null`,
					mailedOn: cycles.mailedOn,
					mailedBy: sql<
						string | null
					>`(select u.name from "user" u where u.id=billing_cycle.mailed_by)`,
					emailed: count("accepted"),
					waiting: count("queued"),
					held: count("restricted"),
					print: count("print"),
					mailed: count("mailed"),
					failed: count("rejected", "uncertain"),
					unreachable: count("unreachable"),
					rest: count("none", "settled", "replaced"),
				})
				.from(cycles)
				.where(allowed)
				.orderBy(desc(cycles.day), asc(cycles.kind))
				.limit(200);
			const settings = policy?.settings ?? noCycle;
			const next: Partial<Record<CycleKind, Preview>> = {};
			if (policy && (settings.on || settings.lead)) {
				const { statement, reminder, today } = await ahead(tx, allowed, policy);
				const sender = { ...access, today };
				for (const [kind, day, on] of [
					...(reminder
						? [["reminder", reminder.day, reminder.on] as const]
						: []),
					...(statement ? [["statement", statement, statement] as const] : []),
				]) {
					const { drafts, outside } = await draft(
						tx,
						allowed,
						kind,
						day,
						settings,
						sender,
					);
					const held = new Set(
						await withheldAmong(
							tx,
							drafts.flatMap((one) =>
								one.state === "queued" && one.email ? [one.email] : [],
							),
						),
					);
					const late =
						kind === "statement"
							? (await roll(tx, allowed, today)).list.flatMap((row) =>
									row.next && row.next.day <= later(day, today)
										? [row.next.cents]
										: [],
								)
							: [];
					next[kind] = {
						day,
						on: later(on, today),
						homes: drafts.map((one) => ({
							id: one.propertyId,
							home: one.data.home,
							name: one.data.name,
							state: one.state,
							held: !!one.email && held.has(one.email.toLowerCase()),
							balance: kind === "statement" ? one.data.balance : one.data.due,
						})),
						late: { count: late.length, cents: total(late) },
						outside: kind === "statement" ? outside : 0,
					};
				}
			}
			return {
				access: {
					send: access.send,
					correct: access.correct,
					today: access.today,
				},
				revision: policy?.revision ?? 0,
				settings,
				since: policy?.since ?? null,
				senders: (
					await tx.execute<{ id: string; name: string }>(
						sql`select u.id,u.name from "user" u where u.id in ${holders("accounting.send")} and ${allowed} and u.closed_at is null order by 2,1`,
					)
				).rows,
				cycles: rows,
				next,
			};
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}
type Preview = {
	// The cycle day or due date, and the day on which it goes out.
	day: string;
	on: string;
	homes: {
		id: string;
		home: string;
		name: string;
		state: ItemState;
		held: boolean;
		balance: number;
	}[];
	late: { count: number; cents: number };
	outside: number;
};

/** Each home of a cycle. */
export async function readCycle(
	actor: Actor,
	id: string,
	database: Pick<Database, "select"> = db,
) {
	return (
		await database
			.select({
				id: items.id,
				propertyId: items.propertyId,
				state: items.state,
				sentOn: items.sentOn,
				data: items.data,
			})
			.from(items)
			.where(and(authorize(actor, "view"), eq(items.cycleId, id)))
			.orderBy(items.position)
	).map(({ data, ...row }) => ({
		...row,
		home: data.home,
		name: data.name,
		balance: data.seen ? data.balance : data.due,
	}));
}

export async function changeCycle(
	actor: Actor,
	input: CycleAction,
	database: Database = db,
	tools: Tools = {},
	late = applyLateCharges,
) {
	if (input.action === "settings")
		return database.transaction(async (tx) => {
			const allowed = authorize(actor, "correct");
			const { today } = await lockBilling(tx, allowed);
			const current = await newest(tx);
			requireBilling(
				(current?.revision ?? 0) === input.revision,
				"Somebody else changed these settings. Refresh and try again.",
			);
			const { settings } = input;
			const same =
				current?.settings.on === settings.on &&
				current.settings.lead === settings.lead;
			const [row] = await tx
				.insert(policies)
				.values({
					settings,
					since: same ? current.since : today,
					actorId: actor.userId,
					officeId: actor.officeId,
				})
				.returning();
			await appendAuditEvent(tx, {
				...auditedBy(actor, { on: settings.on, lead: settings.lead }),
				subject: createAuditSubject(
					"billing_cycle_policy",
					String(row.revision),
				),
				action: "billing.cycle.settings",
			});
			return "Saved.";
		});
	const allowed = authorize(actor, "send");
	if (input.action === "run" || input.action === "skip") {
		const { kind, day, reason } = input;
		const check = async (tx: Tx) => {
			await lockBilling(tx, allowed);
			const policy = await newest(tx);
			requireBilling(policy);
			const next = await ahead(tx, allowed, policy);
			const shown = kind === "statement" ? next.statement : next.reminder?.day;
			requireBilling(
				shown === day,
				"The next one changed. Refresh and try again.",
			);
			return policy;
		};
		if (input.action === "run" && kind === "statement") {
			await database.transaction(check);
			await late(undefined, database);
		}
		return database.transaction(async (tx) => {
			const policy = await check(tx);
			if (input.action === "run") {
				requireBilling(
					await make(tx, policy, kind, day, { actor, reason }, tools),
				);
				return `${cycleKinds[kind]} made. They do not go out again on their day.`;
			}
			const [row] = await tx
				.insert(cycles)
				.values({
					kind,
					day,
					revision: policy.revision,
					actorId: actor.userId,
					officeId: actor.officeId,
					reason,
				})
				.returning();
			await logCycle(tx, actor, row.id, "skip", { kind, day });
			return "Skipped.";
		});
	}
	return database.transaction(async (tx) => {
		const { today } = await lockBilling(tx, allowed);
		if (input.action === "again") {
			const [item] = await tx
				.update(items)
				.set({ state: "queued" })
				.where(
					and(allowed, eq(items.id, input.id), eq(items.state, "rejected")),
				)
				.returning();
			requireBilling(item?.email, "This one is not waiting for another try.");
			await (tools.queue ?? enqueue)(tx, item.id);
			await logCycle(tx, actor, item.cycleId, "again", { item: item.id });
			return "Waiting to send.";
		}
		const [cycle] = await tx
			.select()
			.from(cycles)
			.where(and(allowed, eq(cycles.id, input.id)));
		requireBilling(cycle);
		if (input.action === "resume") {
			requireBilling(
				!cycle.madeOn && cycle.day >= today,
				"This day is over. Run the next one now instead.",
			);
			await tx.delete(cycles).where(and(allowed, eq(cycles.id, cycle.id)));
			await logCycle(tx, actor, cycle.id, "resume", {
				kind: cycle.kind,
				day: cycle.day,
			});
			return "Not skipped any more.";
		}
		requireBilling(
			cycle.packKey && cycle.madeOn && !cycle.mailedOn,
			"This is already recorded, or there is nothing to mail.",
		);
		requireBilling(
			input.on >= cycle.madeOn && input.on <= today,
			`Choose a day from ${cycle.madeOn} through today.`,
		);
		await tx
			.update(cycles)
			.set({ mailedOn: input.on, mailedBy: actor.userId })
			.where(and(allowed, eq(cycles.id, cycle.id)));
		const { rowCount } = await tx
			.update(items)
			.set({ state: "mailed", sentOn: input.on })
			.where(
				and(
					allowed,
					eq(items.cycleId, cycle.id),
					// A later statement may have replaced it before this was recorded.
					sql`(${items.state}='print' or (${items.state}='replaced' and ${items.email} is null))`,
				),
			);
		await logCycle(tx, actor, cycle.id, "mailed", {
			on: input.on,
			count: rowCount,
		});
		return `${rowCount} recorded as mailed.`;
	});
}

/** The print pack of a cycle as it was made, or one page of it. */
export async function cyclePdf(actor: Actor, id: string, propertyId?: string) {
	const allowed = sql<boolean>`(${authorize(actor, "send")} or ${authorize(actor, "export")})`;
	const [cycle] = await db
		.select()
		.from(cycles)
		.where(and(allowed, eq(cycles.id, id)));
	requireBilling(cycle);
	if (propertyId) {
		const [item] = await db
			.select({ data: items.data, remit: association.remittanceAddress })
			.from(items)
			.innerJoin(association, allowed)
			.where(and(eq(items.cycleId, id), eq(items.propertyId, propertyId)));
		requireBilling(item);
		return renderLetters([letterOf(cycle.kind, item.data, item.remit ?? "")]);
	}
	requireBilling(cycle.packKey);
	const { body, contentLength } = await packs.getObject(cycle.packKey);
	try {
		const chunks: Buffer[] = [];
		for await (const part of body) chunks.push(part);
		const bytes = Buffer.concat(chunks);
		requireBilling(
			bytes.length === contentLength && hash(bytes) === cycle.packHash,
		);
		return bytes;
	} finally {
		body.destroy();
	}
}
