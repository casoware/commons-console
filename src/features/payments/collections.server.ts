import { randomUUID } from "node:crypto";
import {
	and,
	desc,
	eq,
	getTableColumns,
	isNull,
	lte,
	type SQL,
	sql,
} from "drizzle-orm";
import { db } from "#/db";
import {
	association,
	billingDeliveries,
	cycleItems,
	cycles,
	invoices,
	propertyRelationships,
} from "#/db/schema";
import { type Actor, under } from "../access/access-sql.server";
import { formatAmount, nextOccurrence } from "../accounting/journal";
import type { Poster } from "../accounting/poster.server";
import {
	authorize,
	balances,
	lockBilling,
	logChange,
	provenance,
	type Tx,
} from "../billing/context.server";
import { deliver, sendOverdueQueue } from "../billing/delivery.server";
import { createDraft, issueInvoice } from "../billing/invoices.server";
import {
	isImportedLate,
	remindersFor,
	requireBilling,
	total,
} from "../billing/model";
import { currentLink, today } from "../properties/access.server";
import { actorOf, pending, policyActor } from "./authorization.server";
import {
	addLateCharge,
	paidByDay,
	recheckLateCharges,
	removeLateCharge,
} from "./late.server";
import {
	bucket,
	type CollectionAction,
	dayDistance,
	lastReminder,
	lateCycles,
	nextCharge,
	openOn,
	penalty,
	plusDays,
	type Reminded,
	removalCauses,
} from "./model";
import {
	collectionEvents as events,
	invoiceRecurrences as repeats,
	collectionRules as rules,
} from "./schema";

/** The last reminder of each invoice that a billing cycle sent by itself. */
async function cycleReminders(tx: Tx, allowed: SQL<boolean>) {
	const sent = await tx
		.select({
			state: cycleItems.state,
			at: cycleItems.createdAt,
			mailedOn: cycles.mailedOn,
			open: sql<{ invoiceId: string }[]>`${cycleItems.data}->'open'`,
		})
		.from(cycleItems)
		.innerJoin(cycles, eq(cycles.id, cycleItems.cycleId))
		.where(
			and(
				allowed,
				eq(cycles.kind, "reminder"),
				sql`(${cycleItems.state} in ('queued','uncertain','accepted','restricted') or (${cycleItems.state}='print' and ${cycles.mailedOn} is not null))`,
			),
		)
		.orderBy(cycles.day, cycleItems.createdAt);
	return new Map(
		sent.flatMap(({ state, at, mailedOn, open }) => {
			const paper = state === "print";
			const reminded: Reminded = {
				at: new Date(Math.max(+at, paper ? Date.parse(mailedOn ?? "") : 0)),
				on: paper ? mailedOn : null,
				method: paper ? "postal" : "email",
				held: state === "restricted",
				cycle: true,
			};
			return open.map((part) => [part.invoiceId, reminded] as const);
		}),
	);
}

/**
 * What is owed at the end of a day, and what to do about it. Payments count
 * from the day they were received. A day that is over only shows its aging.
 */
export async function roll(
	tx: Tx,
	allowed: SQL<boolean>,
	day: string,
	now: string = day,
) {
	const present = day === now;
	const allRules = await tx
		.select()
		.from(rules)
		.where(allowed)
		.orderBy(desc(rules.revision));
	// A reminder shares its id with the delivery attempt, which holds the outcome.
	const history = await tx
		.select({
			...getTableColumns(events),
			delivery: billingDeliveries.state,
			sentOn: billingDeliveries.sentOn,
		})
		.from(events)
		.leftJoin(billingDeliveries, eq(billingDeliveries.id, events.id))
		.where(allowed)
		.orderBy(desc(events.createdAt));
	const byCycle = await cycleReminders(tx, allowed);
	const rows = await balances(tx, allowed);
	const paidOn = await paidByDay(tx, allowed);
	const statuses = await tx
		.select({
			id: invoices.id,
			pending: pending(),
			disputed: sql<boolean>`exists(select 1 from payment_attempt_part part join payment_attempt p on p.id=part.attempt_id where part.invoice_id=invoice.id and (p.disputed or p.adjustment is not null))`,
		})
		.from(invoices)
		.where(allowed);
	const links = await tx
		.select({
			propertyId: propertyRelationships.propertyId,
			personId: propertyRelationships.personId,
			startsOn: propertyRelationships.startsOn,
		})
		.from(propertyRelationships)
		.where(and(allowed, currentLink));
	const list = rows
		.filter(
			(row) =>
				row.entryId && !row.voidEntryId && (present || row.issueDate <= day),
		)
		.map((row) => {
			const reminderMode = remindersFor(row);
			const status = statuses.find((s) => s.id === row.id);
			requireBilling(status);
			const kinds = new Set(
				row.items
					.filter((i) => !["discount", "credit"].includes(i.kind))
					.map((i) => i.kind),
			);
			const match = (scope: string) => allRules.find((r) => r.scope === scope);
			const selected =
				match(row.id) ??
				(kinds.size === 1 ? match([...kinds][0]) : undefined) ??
				match("association");
			const rule = selected?.rule;
			const log = history.filter((e) => e.invoiceId === row.id);
			const hold = log.find((e) =>
				["waiver", "plan", "dispute", "release"].includes(e.kind),
			);
			const removedOn = new Map(
				row.charges.map((charge) => [charge.position, charge.removedOn]),
			);
			// On an earlier day the late charges that stood then count.
			const parts = [
				...row.installments,
				...row.charges.map((charge) => ({
					...charge,
					dueOn: charge.day,
					late: true,
				})),
			]
				.filter((part) => {
					const removed = removedOn.get(part.position);
					return (
						!part.late || (part.dueOn <= day && !(removed && removed <= day))
					);
				})
				.sort(
					(a, b) => a.dueOn.localeCompare(b.dueOn) || a.position - b.position,
				)
				.map(({ position, dueOn, cents, late }) => {
					const age = dayDistance(dueOn, day);
					const paid = paidOn(row.id, position);
					return {
						age,
						position,
						paid,
						dueOn,
						late,
						bucket: bucket(age),
						remaining: openOn({ dueOn, cents, paid }, day),
						cents,
					};
				});
			const remaining = total(parts.map((part) => part.remaining));
			const age = parts.find((p) => p.remaining)?.age ?? 0;
			const historical = "Historical balance";
			const excluded = !present
				? null
				: status.pending
					? "Payment processing"
					: status.disputed
						? "Processor dispute"
						: hold && hold.kind !== "release"
							? hold.kind
							: row.imported
								? historical
								: null;
			const former =
				!!row.propertyId &&
				!links.some(
					(link) =>
						link.propertyId === row.propertyId &&
						link.personId === row.payerId &&
						(link.startsOn ?? "") <= row.issueDate,
				);
			// A former owner gets no new charge, and a late charge brings none.
			const barred =
				!present ||
				former ||
				kinds.has("penalty") ||
				isImportedLate(row) ||
				(excluded && !(excluded === historical && rule?.imported));
			const standing = row.charges.filter((charge) => !charge.removalId);
			// The earlier system charged for these months already.
			const carried = new Set(
				standing.flatMap((one) => (one.carriedFrom ? (one.month ?? []) : [])),
			);
			const first = [rule?.from ?? "", row.lateFrom ?? ""].sort()[1];
			const open = (at: { day: string }) =>
				at.day >= first && !carried.has(at.day.slice(0, 7));
			const release = log.find((e) => e.kind === "release");
			// A person took the late charge of this installment back. It is left
			// alone until somebody lets late fees apply again.
			const spared = new Set(
				row.charges.flatMap(({ removedAt, removedBy, installment }) =>
					removedAt && removedBy && !(release && release.createdAt > removedAt)
						? [installment]
						: [],
				),
			);
			let prior = total(standing.map((charge) => charge.cents));
			const late =
				barred || !rule
					? []
					: parts.filter(
							(part) =>
								!part.late && part.remaining > 0 && !spared.has(part.position),
						);
			const due = late.flatMap((part) => {
				if (!rule) return [];
				const all = lateCycles(part, rule, day);
				// After an exception ends, the cycles that passed meanwhile are gone.
				const since = release
					? (all.filter((at) => at.day <= release.day).at(-1)?.day ?? "")
					: "";
				return all.flatMap((at) => {
					if (
						!open(at) ||
						at.day < since ||
						standing.some(
							(one) =>
								one.installment === part.position && one.cycle === at.cycle,
						)
					)
						return [];
					const fee = penalty(rule, part.cents, at.open, prior);
					prior += fee;
					return fee
						? [
								{
									installment: part.position,
									cycle: at.cycle,
									fee,
									day: at.day,
								},
							]
						: [];
				});
			});
			// The next charge if nothing else is paid.
			const ahead = late.flatMap((part) => {
				const at = rule && nextCharge(part, rule, day, open);
				const fee = penalty(rule, part.cents, part.remaining, prior);
				return at && fee ? [{ day: at.day, fee }] : [];
			});
			const [next] = [...due.map((at) => ({ ...at, day })), ...ahead].sort(
				(a, b) => a.day.localeCompare(b.day),
			);
			return {
				id: row.id,
				issued: row.issueDate,
				reminderMode,
				number: row.displayNumber,
				property: row.snapshot.property ?? row.snapshot.recipient.name,
				propertyId: row.propertyId,
				total: total([
					row.totalCents,
					...parts.map((part) => (part.late ? part.cents : 0)),
				]),
				remaining,
				parts: parts.map(({ paid: _paid, ...part }) => part),
				age,
				due,
				next: next && {
					day: next.day,
					cents: total(
						[...due.map((at) => ({ ...at, day })), ...ahead]
							.filter((at) => at.day === next.day)
							.map((at) => at.fee),
					),
				},
				spared: spared.size > 0,
				excluded,
				former,
				selected: selected ?? null,
				escalate: !!(
					present &&
					remaining &&
					!excluded &&
					rule?.escalate != null &&
					age >= rule.escalate
				),
				charges: row.charges.flatMap(
					({ id, day: on, cents, month, carriedFrom, ...charge }) =>
						on <= day
							? [
									{
										id,
										day: on,
										cents,
										month,
										carriedFrom,
										removedOn: charge.removedOn,
										reason: charge.reason,
										remover: charge.remover,
									},
								]
							: [],
				),
				reminded: lastReminder(log, byCycle.get(row.id)),
				log: log.map((e) => {
					const made = rows.find((r) => r.id === e.chargeId);
					return {
						...e,
						invoice: made && { id: made.id, number: made.displayNumber },
					};
				}),
			};
		});
	return {
		day,
		list,
		bills: rows,
		allRules,
		schedules: await tx.select().from(repeats).where(allowed),
	};
}
export async function readCollections(
	actor: Actor,
	database: Pick<typeof db, "transaction"> = db,
	asOf?: string,
) {
	return database.transaction(async (tx) => {
		const allowed = authorize(actor, "view");
		const [row] = await tx
			.select({
				today: sql<string>`${today}::text`,
				month: association.fiscalEndMonth,
				day: association.fiscalEndDay,
			})
			.from(association)
			.where(allowed)
			.limit(1);
		requireBilling(row);
		requireBilling(!asOf || asOf <= row.today, "Choose a day up to today.");
		const { bills: _bills, ...shown } = await roll(
			tx,
			allowed,
			asOf ?? row.today,
			row.today,
		);
		return { ...shown, fiscal: { month: row.month, day: row.day } };
	});
}
async function currentOwner(
	tx: Tx,
	allowed: SQL<boolean>,
	invoice: { propertyId: string | null; payerId: string; issueDate: string },
) {
	if (!invoice.propertyId) return true;
	const [link] = await tx
		.select()
		.from(propertyRelationships)
		.where(
			and(
				allowed,
				currentLink,
				eq(propertyRelationships.propertyId, invoice.propertyId),
				eq(propertyRelationships.personId, invoice.payerId),
				lte(propertyRelationships.startsOn, invoice.issueDate),
			),
		);
	return !!link;
}
export async function follow(
	actor: Poster,
	id: string,
	method: "email" | "postal",
	sentOn?: string,
	automatic = false,
	mail = deliver,
	database = db,
) {
	actor = under(actor, "accounting.send");
	const reminder = randomUUID();
	// Logged with the delivery attempt, so a refused send leaves no reminder.
	const gate = async (tx: Tx) => {
		const allowed = authorize(actor, "send");
		const { today: day } = await lockBilling(tx, allowed);
		const row = (await roll(tx, allowed, day)).list.find((r) => r.id === id);
		if (
			!row ||
			row.excluded ||
			!row.remaining ||
			row.age <= 0 ||
			row.reminderMode === "none" ||
			(automatic && row.reminderMode !== "policy")
		)
			return false;
		if (automatic) {
			const interval = row.selected?.rule?.reminder;
			const log = row.log.filter((e) => e.kind === "reminder");
			// A failed attempt is tried again on a later day, not after the interval.
			const sent = log.find((e) => e.delivery && e.delivery !== "rejected");
			if (
				!interval ||
				row.age < interval ||
				(sent && dayDistance(sent.day, day) < interval) ||
				log[0]?.day === day ||
				row.selected?.actorId !== actor.userId ||
				row.selected.officeId !== (actor.officeId ?? null)
			)
				return false;
		}
		await tx.insert(events).values({
			...provenance(actor),
			id: reminder,
			invoiceId: id,
			day,
			kind: "reminder",
			reason: method,
			revision: row.selected?.revision,
		});
		await logChange(tx, actor, "collection", reminder, "reminder");
		return true;
	};
	const state = await mail(
		actor,
		{
			id: reminder,
			target: "invoice",
			targetId: id,
			method,
			sentOn,
			reviewed: false,
		},
		{ reminder: true, gate, database },
	);
	return state === "recorded" || state === "accepted";
}
export async function changeCollections(
	actor: Actor,
	input: CollectionAction,
	database = db,
) {
	actor = under(actor, "accounting.approve");
	if (input.action === "follow") {
		let sent = 0,
			held = 0;
		for (const id of new Set(input.ids))
			if (
				await follow(
					actor,
					id,
					input.method,
					input.sentOn,
					false,
					async (...send) => {
						const state = await deliver(...send);
						if (state === "restricted") held++;
						return state;
					},
					database,
				).catch(() => false)
			)
				sent++;
		return [
			`${sent} recorded or accepted`,
			...(held ? [`${held} held, because mail is limited`] : []),
			`${input.ids.length - sent - held} excluded or need review`,
		].join(" · ");
	}
	return database.transaction(async (tx) => {
		const allowed = sql<boolean>`${authorize(actor, "approve")} and ${authorize(actor, "correct")}`;
		const { today: day } = await lockBilling(tx, allowed);
		if (input.action === "rule") {
			const [row] = await tx
				.insert(rules)
				.values({
					...provenance(actor),
					scope: input.scope,
					rule: input.rule,
					reason: input.reason,
				})
				.returning();
			await logChange(tx, actor, "collection", String(row.revision), "policy");
		} else if (input.action === "stop") {
			const [updated] = await tx
				.update(repeats)
				.set({ stoppedAt: new Date() })
				.where(
					and(allowed, eq(repeats.id, input.id), isNull(repeats.stoppedAt)),
				)
				.returning();
			requireBilling(updated);
			await logChange(tx, actor, "recurrence", input.id, "stop");
		} else if (input.action === "remove") {
			const reason =
				input.cause === "other"
					? input.note
					: [removalCauses[input.cause], input.note].filter(Boolean).join(": ");
			requireBilling(reason, "Say why the charge is removed.");
			const credit = await removeLateCharge(
				tx,
				under(actor, "accounting.correct"),
				input.id,
				reason,
				day,
				input.paid,
			);
			return credit
				? `Late charge removed. ${formatAmount(credit)} is now credit.`
				: "Late charge removed.";
		} else {
			const [bill] = await tx
				.select()
				.from(invoices)
				.where(
					and(allowed, eq(invoices.id, input.id), isNull(invoices.voidEntryId)),
				);
			requireBilling(bill?.entryId);
			if (input.action === "repeat") {
				requireBilling(
					!bill.imported &&
						!bill.runId &&
						!bill.items.some((i) => i.kind === "penalty") &&
						input.next > day &&
						input.through >= input.next &&
						(await currentOwner(tx, allowed, bill)),
					"Use an individual invoice and future dates with a current recipient.",
				);
				const [row] = await tx
					.insert(repeats)
					.values({
						...provenance(actor),
						invoiceId: bill.id,
						first: input.next,
						next: input.next,
						through: input.through,
						dueDays: input.dueDays,
						frequency: input.frequency,
					})
					.returning();
				await logChange(tx, actor, "recurrence", row.id, "schedule");
			} else {
				await tx.insert(events).values({
					...provenance(actor),
					invoiceId: bill.id,
					kind: input.kind,
					day,
					reason: input.reason,
				});
				await logChange(tx, actor, "collection", bill.id, input.kind);
			}
		}
		return "Saved.";
	});
}
export async function runRecurrence(id: string) {
	return db.transaction(async (tx) => {
		const [source] = await tx
			.select()
			.from(repeats)
			.where(
				and(
					eq(repeats.id, id),
					isNull(repeats.stoppedAt),
					lte(repeats.next, today),
				),
			);
		if (!source) return;
		const actor = actorOf(source);
		const allowed = sql<boolean>`${authorize(actor, "post")} and ${authorize(actor, "approve")}`;
		await lockBilling(tx, allowed);
		const [schedule] = await tx
			.select()
			.from(repeats)
			.where(
				and(
					allowed,
					eq(repeats.id, id),
					isNull(repeats.stoppedAt),
					eq(repeats.next, source.next),
				),
			)
			.for("update");
		if (!schedule || schedule.next > schedule.through) return;
		const [bill] = await tx
			.select()
			.from(invoices)
			.where(
				and(
					allowed,
					eq(invoices.id, schedule.invoiceId),
					isNull(invoices.voidEntryId),
				),
			);
		if (
			!bill?.entryId ||
			bill.imported ||
			!(await currentOwner(tx, allowed, bill))
		)
			return;
		const chargeId = randomUUID();
		await createDraft(tx, actor, chargeId, {
			payerId: bill.payerId,
			propertyId: bill.propertyId ?? undefined,
			fundId: bill.fundId,
			items: bill.items,
			issueDate: schedule.next,
			dueDates: [plusDays(schedule.next, schedule.dueDays)],
			terms: bill.snapshot.terms,
			attachmentId: bill.attachmentId ?? undefined,
		});
		await issueInvoice(tx, actor, chargeId);
		await tx.insert(events).values({
			...provenance(actor),
			invoiceId: bill.id,
			kind: "recurring",
			reason: schedule.frequency,
			day: schedule.next,
			chargeId,
		});
		const next = nextOccurrence(
			schedule.first,
			schedule.next,
			schedule.frequency,
		);
		const result = await tx
			.update(repeats)
			.set({ next, stoppedAt: next > schedule.through ? new Date() : null })
			.where(and(allowed, eq(repeats.id, id)));
		requireBilling(result.rowCount);
	});
}
/**
 * Charges what is late on a day, which is today unless a billing cycle names
 * its own, and takes back what money received in time rules out. Running it
 * again changes nothing. One charge that fails does not hold up the others.
 */
export async function applyLateCharges(
	day?: string,
	database: Pick<typeof db, "transaction"> = db,
) {
	return database.transaction(async (tx) => {
		const done = { charged: 0, removed: 0, failed: 0 };
		const [latest] = await tx
			.select()
			.from(rules)
			.orderBy(desc(rules.revision))
			.limit(1);
		// Without a rule nothing is ever charged.
		if (!latest) return done;
		const allowed = authorize(policyActor(latest), "post");
		const { today } = await lockBilling(tx, allowed);
		const on = day ?? today;
		requireBilling(on <= today, "Choose a day up to today.");
		const back = await recheckLateCharges(
			tx,
			allowed,
			`${removalCauses.ontime}: entered later`,
		);
		done.removed = back.filter((one) => !one.blocked).length;
		const { list, bills } = await roll(tx, allowed, on);
		for (const { id, due, selected } of list) {
			const bill = bills.find((row) => row.id === id);
			const rule = selected?.rule;
			if (!due.length || !rule || !bill) continue;
			try {
				await tx.transaction(async (step) => {
					for (const one of due)
						await addLateCharge(step, selected, rule, bill, one, on);
				});
				done.charged += due.length;
			} catch {
				done.failed++;
			}
		}
		return done;
	});
}
export async function runCollections() {
	await sendOverdueQueue().catch(() => undefined);
	const late = await applyLateCharges();
	const due = await db
		.select({ id: repeats.id })
		.from(repeats)
		.where(and(isNull(repeats.stoppedAt), lte(repeats.next, today)));
	for (const item of due) await runRecurrence(item.id).catch(() => undefined);
	const selected = await db
		.select()
		.from(rules)
		.where(sql`${rules.rule}->>'reminder' is not null`)
		.orderBy(desc(rules.revision));
	const seen = new Set<string>();
	for (const rule of selected) {
		const actor = actorOf(rule);
		const key = `${actor.userId}/${actor.officeId}`;
		if (seen.has(key)) continue;
		seen.add(key);
		const list = await db
			.transaction(async (tx) => {
				const allowed = authorize(actor, "send");
				const settings = await lockBilling(tx, allowed);
				return (await roll(tx, allowed, settings.today)).list.filter(
					(r) =>
						r.reminderMode === "policy" &&
						r.selected?.rule?.reminder &&
						r.remaining &&
						!r.excluded &&
						r.age > 0,
				);
			})
			.catch(() => []);
		for (const row of list)
			await follow(actor, row.id, "email", undefined, true).catch(
				() => undefined,
			);
	}
	if (late.failed)
		throw new Error(`${late.failed} invoices could not be charged late fees`);
}
