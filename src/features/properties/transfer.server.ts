import { randomUUID } from "node:crypto";
import type { SQL, SQLWrapper } from "drizzle-orm";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
	attempts,
	deliveryContacts,
	accessGrants as grants,
	invitations,
	invoiceRecurrences,
	invoices,
	propertyRelationships as links,
	mandates,
	noticeDeliveries,
	notices,
	titleParticipants as participants,
	people,
	properties,
	receipts,
	titleChanges as sales,
} from "#/db/schema";
import { type Actor, can, under } from "../access/access-sql.server";
import {
	balances,
	fingerprint,
	lockBilling,
	logChange,
	type Tx,
} from "../billing/context.server";
import { target } from "../communications/notices.server";
import { closeWithTransfer } from "../forms/closings.server";
import { publicFiles } from "../forms/statements.server";
import { referencesIn } from "../references/references.server";
import {
	currentLink,
	type Database,
	endAccess,
	ensure,
	today,
} from "./access.server";
import { inOrder } from "./interval";
import { sendInvitation, updateHousehold } from "./residents.server";
import { transfer } from "./transfer";
import type { Outstanding } from "./transfer-schema";
export function mayTransfer(a: Actor, propertyId: string | SQLWrapper) {
	const property = { propertyId };
	return sql<boolean>`(${can(a, "properties.view")} and ${can(a, "properties.correct", property)} and ${can(a, "properties.transfer", property)} and ${can(a, "properties.invite", property)} and ${can(a, "accounting.view")})`;
}
async function review(tx: Tx, a: Actor, id: string) {
	const permit = mayTransfer(a, id);
	const [lot] = await tx
		.select({ revision: properties.revision, day: sql<string>`${today}::text` })
		.from(properties)
		.where(and(permit, eq(properties.id, id), eq(properties.status, "active")))
		.for("share");
	ensure(lot);
	const existing = await tx
		.select()
		.from(links)
		.where(
			and(
				permit,
				eq(links.propertyId, id),
				sql`(${links.endsOn} is null or ${links.endsOn}>${today})`,
			),
		)
		.orderBy(links.id)
		.for("share");
	const parties = await tx
		.select({
			id: people.id,
			name: people.name,
			kind: people.kind,
			email: people.email,
			revision: people.revision,
		})
		.from(people)
		.where(permit)
		.orderBy(people.id)
		.for("share");
	const bills = await balances(
		tx,
		sql<boolean>`(${permit} and ${invoices.propertyId}=${id} and ${invoices.entryId} is not null and ${invoices.voidEntryId} is null)`,
	);
	const open = bills
		.filter((b) => b.remaining > 0)
		.map((b) => ({ invoice: b.displayNumber, remaining: b.remaining }));
	const credits = await tx
		.select({
			payer: receipts.payerId,
			fund: receipts.fundId,
			cents: sql<string>`sum(${receipts.creditDelta})::text`,
		})
		.from(receipts)
		.where(
			and(permit, eq(receipts.propertyId, id), isNull(receipts.reversalId)),
		)
		.groupBy(receipts.payerId, receipts.fundId)
		.having(sql`sum(${receipts.creditDelta})<>0`)
		.orderBy(receipts.payerId, receipts.fundId);
	const pending = await tx
		.select({ id: attempts.id })
		.from(attempts)
		.where(
			and(
				permit,
				eq(attempts.propertyId, id),
				inArray(attempts.state, ["reserved", "open", "processing"]),
			),
		)
		.orderBy(attempts.id);
	const balancesDue: Outstanding = {
		open,
		credits,
		pending: pending.map((item) => item.id),
	};
	const history = await tx
		.select()
		.from(sales)
		.where(and(permit, eq(sales.propertyId, id)))
		.orderBy(sales.createdAt);
	const documents = await publicFiles(tx, permit);
	return {
		day: lot.day,
		existing,
		parties,
		balances: balancesDue,
		history,
		documents,
		snapshot: fingerprint({
			lot,
			existing: existing.map((r) => [r.id, r.endsOn]),
			people: parties.map((p) => [p.id, p.revision]),
			balancesDue,
		}),
	};
}
export function previewSale(db: Database, a: Actor, id: string) {
	return db.transaction((tx) => review(tx, a, id));
}
// Ends relationships on the day the home changed hands, with everything that
// rests on them: sign-in rights, invitations, the billing recipient, automatic
// payments, repeated invoices and notices not yet sent. Returns the billing
// recipients it removed.
export async function endOwnership(
	tx: Tx,
	actorId: string,
	permit: SQL<boolean>,
	propertyId: string,
	ended: readonly { id: string; personId: string | null }[],
	day: string,
) {
	const endedIds = ended.map((row) => row.id);
	const affected = ended.map((r) => r.personId).filter((p): p is string => !!p);
	const retired = await tx
		.update(links)
		.set({ endsOn: day })
		.where(
			and(
				permit,
				eq(links.propertyId, propertyId),
				inArray(links.id, endedIds),
				currentLink,
			),
		)
		.returning({ id: links.id });
	ensure(retired.length === ended.length);
	for (const row of ended) await endAccess(tx, row.id, day);
	const departed = await tx
		.update(invitations)
		.set({ revokedAt: new Date(), revokedBy: actorId })
		.where(
			and(
				permit,
				inArray(invitations.relationshipId, endedIds),
				isNull(invitations.revokedAt),
			),
		)
		.returning({ id: invitations.userId });
	if (departed.length)
		await tx
			.update(grants)
			.set({ revokedAt: new Date() })
			.where(
				and(
					permit,
					eq(grants.propertyId, propertyId),
					inArray(grants.role, ["resident", "owner"]),
					inArray(
						grants.userId,
						departed.map((r) => r.id),
					),
					isNull(grants.revokedAt),
					sql`not exists(select 1 from home_invitation i join property_relationship h on h.id=i.relationship_id where i.user_id=${grants.userId} and h.property_id=${propertyId} and i.approved_at is not null and i.revoked_at is null and h.starts_on<=${today} and (h.ends_on is null or h.ends_on>${today}))`,
				),
			);
	const contacts = await tx
		.delete(deliveryContacts)
		.where(and(permit, inArray(deliveryContacts.relationshipId, endedIds)))
		.returning();
	await tx
		.update(mandates)
		.set({ cancelledAt: new Date() })
		.where(
			and(
				permit,
				eq(mandates.propertyId, propertyId),
				inArray(mandates.relationshipId, endedIds),
				isNull(mandates.cancelledAt),
			),
		);
	await tx
		.update(invoiceRecurrences)
		.set({ stoppedAt: new Date() })
		.where(
			and(
				permit,
				isNull(invoiceRecurrences.stoppedAt),
				sql`exists(select 1 from ${invoices} where ${invoices.id}=${invoiceRecurrences.invoiceId} and ${invoices.propertyId}=${propertyId} and ${inArray(invoices.payerId, affected)})`,
			),
		);
	// A notice addressed to a person is still deliverable through another eligible lot.
	await tx
		.update(noticeDeliveries)
		.set({
			status: "skipped",
			reason: "Relationship ended",
			updatedAt: new Date(),
		})
		.where(
			and(
				permit,
				inArray(noticeDeliveries.personId, affected),
				inArray(noticeDeliveries.status, ["queued", "held", "postal"]),
				sql`not exists(select 1 from ${notices} join ${people} on ${people.id}=${noticeDeliveries.personId} where ${notices.id}=${noticeDeliveries.noticeId} and ${target})`,
			),
		);
	return contacts;
}
export async function confirmSale(
	db: Database,
	a: Actor,
	raw: unknown,
	send = sendInvitation,
) {
	a = under(a, "properties.transfer");
	const input = transfer.parse(raw),
		{ propertyId: id, effective, sellers, buyers, expires } = input;
	const permit = mayTransfer(a, id);
	const saved = await db.transaction(async (tx) => {
		await lockBilling(tx, permit);
		const [home] = await tx
			.select({ id: properties.id })
			.from(properties)
			.where(and(permit, eq(properties.id, id)))
			.for("update");
		ensure(home);
		const current = await review(tx, a, id),
			due = current.balances;
		ensure(
			current.snapshot === input.snapshot,
			"Balances or parties changed. Refresh and review.",
		);
		ensure(
			effective <= current.day && expires > current.day,
			"Confirm only a completed sale. Choose a future invitation expiry.",
		);
		ensure(
			input.followup ||
				!(due.open.length || due.credits.length || due.pending.length),
			"Record outstanding items and who will follow up.",
		);
		const documents = await publicFiles(tx, permit, input.documents);
		ensure(documents.length === input.documents.length);
		const departing = current.existing.filter(
			(r) =>
				sellers.includes(r.id) &&
				r.role === "owner" &&
				inOrder({ ...r, endsOn: effective }),
		);
		ensure(departing.length === sellers.length);
		const sellersIds = departing
			.map((row) => row.personId)
			.filter((v): v is string => !!v);
		const ended = current.existing.filter(
			(r) =>
				sellers.includes(r.id) ||
				(r.representsId && sellersIds.includes(r.representsId)),
		);
		ensure(
			ended.every((r) => inOrder({ ...r, endsOn: effective })),
			"Resolve later representative appointments first.",
		);
		const incoming = current.parties.filter((p) => buyers.includes(p.id));
		ensure(
			incoming.length === buyers.length &&
				incoming.every(
					(p) =>
						!current.existing.some(
							(r) => r.role === "owner" && r.personId === p.id,
						),
				),
		);
		const [event] = await tx
			.insert(sales)
			.values({
				propertyId: id,
				effective,
				actorId: a.userId,
				officeId: a.officeId,
				reason: input.reason,
				balances: due,
				followup: input.followup,
				welcome: input.welcome,
				documents: input.documents,
			})
			.returning({ id: sales.id });
		const endedIds = ended.map((row) => row.id);
		await endOwnership(tx, a.userId, permit, id, ended, effective);
		const newOwners = incoming.map((person) => ({
			id: randomUUID(),
			personId: person.id,
			propertyId: id,
			role: "owner" as const,
			residence: "unknown" as const,
			startsOn: effective,
			createdBy: a.userId,
		}));
		await tx.insert(links).values(newOwners);
		await tx.insert(participants).values([
			...endedIds.map((relationshipId) => ({
				transferId: event.id,
				relationshipId,
				role: "outgoing" as const,
			})),
			...newOwners.map((owner) => ({
				transferId: event.id,
				relationshipId: owner.id,
				role: "incoming" as const,
			})),
		]);
		await closeWithTransfer(tx, a, permit, id, effective);
		await logChange(tx, a, "transfer", event.id, "confirm", { propertyId: id });
		return { id: event.id, newOwners };
	});
	// Issuing an invitation cannot grant access or roll back a confirmed transfer.
	const pending: string[] = [];
	for (const owner of saved.newOwners) {
		const result = await updateHousehold(
			db,
			a,
			{
				action: "invite",
				propertyId: id,
				relationshipId: owner.id,
				expiresOn: expires,
			},
			async (invitation) => {
				const [still] = await db
					.select({ id: links.id })
					.from(links)
					.where(and(permit, currentLink, eq(links.id, owner.id)));
				ensure(still);
				const names = await referencesIn(db, input.documents);
				await send({
					...invitation,
					welcome: input.welcome,
					documents: Object.values(names).flatMap((name) => name ?? []),
				});
			},
		);
		if (!result.ok) pending.push(owner.personId);
	}
	return { id: saved.id, pending };
}
