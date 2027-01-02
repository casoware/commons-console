import { and, eq, inArray, isNull } from "drizzle-orm";
import {
	archiveRecords as archive,
	propertyRelationships as links,
} from "#/db/schema";
import { type Actor, under } from "#/features/access/access.server";
import {
	authorize,
	lockBilling,
	logChange,
	recipient,
	type Tx,
} from "./context.server";
import { type Change, requireBilling } from "./model";
import { receipts } from "./schema";

// Says who made imported payments. Nothing posts: the journal keeps the home
// and the person billed, which do not change with the payer.
export async function assignPayments(
	tx: Tx,
	actor: Actor,
	{ ids, personId }: Extract<Change, { action: "assign" }>,
) {
	actor = under(actor, "accounting.correct");
	const allowed = authorize(actor, "correct");
	await lockBilling(tx, allowed);
	const rows = await tx
		.select({
			id: archive.id,
			propertyId: archive.propertyId,
			day: archive.day,
			personId: archive.personId,
			receiptId: archive.receiptId,
		})
		.from(archive)
		.where(
			and(
				allowed,
				inArray(archive.id, ids),
				eq(archive.category, "payment"),
				isNull(archive.undoneAt),
			),
		)
		.orderBy(archive.id)
		.for("update");
	requireBilling(
		rows.length === ids.length,
		"A payment is no longer on record. Refresh and choose again.",
	);
	const holders = await tx
		.selectDistinct({
			propertyId: links.propertyId,
			personId: links.personId,
			role: links.role,
			startsOn: links.startsOn,
			endsOn: links.endsOn,
		})
		.from(links)
		.where(
			and(
				allowed,
				inArray(
					links.propertyId,
					rows.flatMap((r) => r.propertyId ?? []),
				),
				inArray(links.role, ["owner", "representative"]),
			),
		);
	const chosen = rows.flatMap((row) => {
		const here = holders.filter((h) => h.propertyId === row.propertyId);
		if (personId) {
			requireBilling(
				here.some((h) => h.personId === personId),
				"Choose a present or past owner of the home. Add the relationship in Properties first.",
			);
			return [{ row, payer: personId }];
		}
		// An owner whose start was not recorded may have owned the home that day.
		// That keeps a payment from being given to anybody without a person's
		// choice, and never proves who paid it.
		const possible = here.filter(
			(h) =>
				h.role === "owner" &&
				(!h.startsOn || h.startsOn <= row.day) &&
				(!h.endsOn || h.endsOn > row.day),
		);
		const [payer, ...others] = new Set(possible.map((h) => h.personId));
		const proven = possible.some((h) => h.startsOn);
		return !row.personId && payer && proven && !others.length
			? [{ row, payer }]
			: [];
	});
	requireBilling(
		chosen.length,
		"No selected payment has exactly one owner on its date. Choose the person for each.",
	);
	for (const { row, payer } of chosen) {
		const person = await recipient(tx, allowed, payer);
		await tx
			.update(archive)
			.set({ personId: person.id })
			.where(and(allowed, eq(archive.id, row.id)));
		if (row.receiptId)
			await tx
				.update(receipts)
				.set({ payerId: person.id, payer: person })
				.where(
					and(
						allowed,
						eq(receipts.id, row.receiptId),
						receipts.imported,
						eq(receipts.creditDelta, 0),
					),
				);
		await logChange(tx, actor, "archive_record", row.id, "assign", {
			personId: person.id,
			previous: row.personId,
		});
	}
	const left = rows.length - chosen.length;
	return left
		? `Payer recorded for ${chosen.length}. ${left} had no single owner on that date.`
		: "Payer recorded.";
}

// What one home owes and has paid, for people who may see the books. Null for
// everyone else, so that the property page shows nothing.
