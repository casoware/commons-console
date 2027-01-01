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
	invoices,
	propertyRelationships,
} from "#/db/schema";
import { type Actor, under } from "../access/access-sql.server";
import { nextOccurrence } from "../accounting/journal";
import type { Poster } from "../accounting/poster.server";
import {
	authorize,
	balances,
	fingerprint,
	lockBilling,
	logChange,
	provenance,
	type Tx,
} from "../billing/context.server";
import { deliver, sendOverdueQueue } from "../billing/delivery.server";
import { createDraft, issueInvoice } from "../billing/invoices.server";
import { remindersFor, requireBilling, total } from "../billing/model";
import { currentLink, today } from "../properties/access.server";
import { actorOf, pending } from "./authorization.server";
import {
	bucket,
	type CollectionAction,
	dayDistance,
	penalty,
	plusDays,
} from "./model";
import {
	attempts,
	collectionEvents as events,
	invoiceRecurrences as repeats,
	collectionRules as rules,
} from "./schema";

async function roll(tx: Tx, allowed: SQL<boolean>, day: string) {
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
		})
		.from(events)
		.leftJoin(billingDeliveries, eq(billingDeliveries.id, events.id))
		.where(allowed)
		.orderBy(desc(events.createdAt));
	const rows = await balances(tx, allowed);
	const statuses = await tx
		.select({
			id: invoices.id,
			pending: pending(),
			disputed: sql<boolean>`exists(select 1 from ${attempts} where ${attempts.invoiceId}=invoice.id and (${attempts.disputed} or ${attempts.adjustment} is not null))`,
		})
		.from(invoices)
		.where(allowed);
	const list = rows
		.filter((row) => row.entryId && !row.voidEntryId)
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
			const selected = row.imported
				? undefined
				: (match(row.id) ??
					(kinds.size === 1 ? match([...kinds][0]) : undefined) ??
					match("association"));
			const rule = selected?.rule;
			const log = history.filter((e) => e.invoiceId === row.id);
			const hold = log.find((e) =>
				["waiver", "plan", "dispute", "release"].includes(e.kind),
			);
			const parts = row.installments.map((part) => {
				const age = dayDistance(part.dueOn, day);
				return {
					age,
					dueOn: part.dueOn,
					bucket: bucket(age),
					remaining: part.remaining,
					cents: part.cents,
				};
			});
			const age = parts.find((p) => p.remaining)?.age ?? 0;
			const excluded = row.imported
				? "Historical balance"
				: status.pending
					? "Payment processing"
					: status.disputed
						? "Processor dispute"
						: hold && hold.kind !== "release"
							? hold.kind
							: null;
			const penalties = log.filter(
				(e) =>
					e.kind === "penalty" &&
					e.chargeId &&
					rows.some((r) => r.id === e.chargeId && !r.voidEntryId),
			);
			const previous = total(
				penalties.map(
					(e) => rows.find((r) => r.id === e.chargeId)?.totalCents ?? 0,
				),
			);
			const eligible =
				rule &&
				!excluded &&
				!kinds.has("penalty") &&
				(!penalties.length ||
					(rule.repeatDays &&
						dayDistance(penalties[0].day, day) >= rule.repeatDays));
			const overdue = parts.filter(
				(p) => p.remaining > 0 && p.age > (rule?.grace ?? 0),
			);
			const fee = eligible
				? penalty(
						rule,
						total(overdue.map((p) => p.cents)),
						total(overdue.map((p) => p.remaining)),
						age,
						previous,
					)
				: 0;
			const preview = fingerprint({
				day,
				invoice: row.id,
				fee,
				remaining: row.remaining,
				revision: selected?.revision,
				previous,
			});
			return {
				id: row.id,
				issued: row.issueDate,
				reminderMode,
				number: row.displayNumber,
				property: row.snapshot.property ?? row.snapshot.recipient.name,
				propertyId: row.propertyId,
				total: row.totalCents,
				remaining: row.remaining,
				parts,
				age,
				fee,
				preview,
				excluded,
				selected: selected ?? null,
				escalate: !!(
					row.remaining &&
					!excluded &&
					rule?.escalate != null &&
					age >= rule.escalate
				),
				log,
			};
		});
	return {
		list,
		allRules,
		schedules: await tx.select().from(repeats).where(allowed),
	};
}
export async function readCollections(actor: Actor, database = db) {
	return database.transaction(async (tx) => {
		const allowed = authorize(actor, "view");
		const [row] = await tx
			.select({ today: sql<string>`${today}::text` })
			.from(association)
			.where(allowed)
			.limit(1);
		requireBilling(row);
		return roll(tx, allowed, row.today);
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
			} else if (input.action === "hold") {
				await tx.insert(events).values({
					...provenance(actor),
					invoiceId: bill.id,
					kind: input.kind,
					day,
					reason: input.reason,
				});
				await logChange(tx, actor, "collection", bill.id, input.kind);
			} else {
				const impact = (await roll(tx, allowed, day)).list.find(
					(r) => r.id === bill.id,
				);
				const rule = impact?.selected?.rule;
				requireBilling(
					impact?.fee &&
						rule?.accountId &&
						impact.preview === input.preview &&
						(await currentOwner(tx, allowed, bill)),
					"Review the current balance and exclusions before approving.",
				);
				const chargeId = randomUUID();
				await createDraft(tx, actor, chargeId, {
					fundId: bill.fundId,
					payerId: bill.payerId,
					propertyId: bill.propertyId ?? undefined,
					issueDate: day,
					dueDates: [plusDays(day, rule.dueDays ?? 0)],
					items: [
						{
							kind: "penalty",
							description: `Late charge · ${impact.number}`,
							quantity: 1000,
							unitCents: impact.fee,
							accountId: rule.accountId,
							authority: rule.authority,
						},
					],
				});
				await issueInvoice(tx, actor, chargeId);
				await tx.insert(events).values({
					...provenance(actor),
					invoiceId: bill.id,
					kind: "penalty",
					day,
					reason: rule.authority,
					chargeId,
					revision: impact.selected?.revision,
				});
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
export async function runCollections() {
	await sendOverdueQueue().catch(() => undefined);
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
}
