// What a home owes, and how that came about, for a statement. It shows what the
// person who gets the bills of the home may see: what was billed since they own
// it and what names somebody who lives there now. What a former owner owes
// stays out.
import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import {
	association,
	journalEntries,
	propertyRelationships as links,
} from "#/db/schema";
import { pending } from "../payments/authorization.server";
import { currentLink, today } from "../properties/access.server";
import { balances, policy, roster, type Tx } from "./context.server";
import type { Line, Open } from "./cycle";
import { besides, isPayment, ownLabel, total } from "./model";
import { allocations, cycleItems, cycles, invoices, receipts } from "./schema";

type Move = Line & { key: string; group: string };

export async function homeAccounts(tx: Tx, allowed: SQL<boolean>) {
	const homes = await roster(tx, allowed);
	const order = (await policy(tx, allowed))?.settings ?? { order: "oldest" };
	const [now] = await tx
		.select({ today: sql<string>`${today}::text` })
		.from(association)
		.where(allowed);
	const ties = await tx
		.select({
			propertyId: links.propertyId,
			personId: links.personId,
			startsOn: links.startsOn,
			// An invoice from before the sale was recorded names the seller.
			recorded: sql<
				number | null
			>`(select extract(epoch from max(sale.created_at))::float8 from title_participant t join title_change sale on sale.id=t.transfer_id where t.relationship_id=${links.id} and t.role='incoming')`,
		})
		.from(links)
		.where(and(allowed, currentLink));
	const held = new Map(
		(
			await tx
				.select({
					id: invoices.id,
					created: sql<number>`extract(epoch from ${invoices.createdAt})::float8`,
					// Of a payment under way.
					processing: pending(),
					canceledOn: sql<
						string | null
					>`(select e.accounting_date::text from journal_entry e where e.id=invoice.void_entry_id)`,
				})
				.from(invoices)
				.where(allowed)
		).map((row) => [row.id, row]),
	);
	const bills = (await balances(tx, allowed)).filter((bill) => bill.entryId);
	const paid = await tx
		.select({
			id: receipts.id,
			propertyId: receipts.propertyId,
			payerId: receipts.payerId,
			kind: receipts.kind,
			receivedOn: receipts.receivedOn,
			credit: receipts.creditDelta,
			reversedOn: journalEntries.accountingDate,
			parts: sql<
				Record<string, number>
			>`coalesce((select jsonb_object_agg(a.invoice_id,a.cents) from (select part.invoice_id,sum(part.cents) as cents from ${allocations} part where part.receipt_id=${receipts.id} group by 1) a),'{}'::jsonb)`,
		})
		.from(receipts)
		.leftJoin(journalEntries, eq(journalEntries.id, receipts.reversalId))
		.where(allowed)
		.orderBy(receipts.receivedOn, receipts.createdAt);
	// The last statement that reached the person.
	const last = await tx
		.selectDistinctOn([cycleItems.propertyId], {
			propertyId: cycleItems.propertyId,
			personId: cycleItems.personId,
			data: cycleItems.data,
		})
		.from(cycleItems)
		.innerJoin(cycles, eq(cycles.id, cycleItems.cycleId))
		.where(
			and(
				allowed,
				eq(cycles.kind, "statement"),
				inArray(cycleItems.state, ["accepted", "uncertain", "mailed"]),
			),
		)
		.orderBy(cycleItems.propertyId, sql`${cycleItems.createdAt} desc`);
	const accounts = homes.map((home) => {
		const person = home.recipient?.id;
		const here = ties.filter((tie) => tie.propertyId === home.propertyId);
		const people = new Set(here.map((tie) => tie.personId));
		const own = here.find((tie) => tie.personId === person);
		const mine = bills.filter(
			(bill) =>
				bill.propertyId === home.propertyId &&
				(people.has(bill.payerId) ||
					(own?.startsOn &&
						own.startsOn <= bill.issueDate &&
						!(
							own.recorded && own.recorded > (held.get(bill.id)?.created ?? 0)
						))),
		);
		const ids = new Map(mine.map((bill) => [bill.id, bill]));
		const merged = new Set(
			mine.flatMap((bill) =>
				bill.charges.flatMap((charge) => charge.carriedFrom ?? []),
			),
		);
		const moves: Move[] = [];
		for (const bill of mine) {
			const text = `${bill.items.map((item) => item.description).join(", ")} · ${bill.displayNumber}`;
			const common = { group: bill.id, text };
			moves.push({
				...common,
				key: `bill/${bill.id}`,
				on: bill.issueDate,
				cents: bill.totalCents,
			});
			if (bill.voidEntryId)
				moves.push({
					...common,
					key: `void/${bill.id}`,
					on: held.get(bill.id)?.canceledOn ?? bill.issueDate,
					text: `${text}, ${merged.has(bill.id) ? "moved to the invoices it was for" : "canceled"}`,
					cents: -bill.totalCents,
				});
			for (const charge of bill.charges) {
				const late = {
					group: charge.id,
					text: `Late charge${charge.month ? ` for ${charge.month}` : ""} · ${bill.displayNumber}`,
				};
				moves.push({
					...late,
					key: `late/${charge.id}/${bill.id}`,
					on: charge.day,
					cents: charge.cents,
				});
				if (charge.removedOn)
					moves.push({
						...late,
						key: `waived/${charge.id}/${bill.id}`,
						on: charge.removedOn,
						text: `${late.text}, removed`,
						cents: -charge.cents,
					});
			}
		}
		for (const receipt of paid) {
			if (receipt.propertyId !== home.propertyId) continue;
			const parts = Object.entries(receipt.parts).filter(([id]) => ids.has(id));
			if (people.has(receipt.payerId) && receipt.credit)
				parts.push(["credit", receipt.credit]);
			for (const [part, cents] of parts) {
				const text = ownLabel(receipt.kind);
				moves.push({
					key: `paid/${receipt.id}/${part}`,
					group: receipt.id,
					on: receipt.receivedOn,
					text: isPayment(receipt.kind) ? `Payment received · ${text}` : text,
					cents: -cents,
				});
				if (receipt.reversedOn)
					moves.push({
						key: `back/${receipt.id}/${part}`,
						group: `${receipt.id}/back`,
						on: receipt.reversedOn,
						text: `${text} taken back`,
						cents,
					});
			}
		}
		const open: Open[] = mine
			.flatMap((bill) =>
				bill.voidEntryId
					? []
					: bill.parts
							.filter((part) => part.remaining > 0)
							.map((part) => ({
								invoiceId: bill.id,
								position: part.position,
								number: bill.displayNumber,
								what: part.late
									? "Late charge"
									: bill.items.map((item) => item.description).join(", "),
								dueOn: part.dueOn,
								cents: part.remaining,
							})),
			)
			.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
		const before = last.find(
			(row) =>
				row.propertyId === home.propertyId && row.personId === (person ?? null),
		);
		// The first statement tells how the open invoices came about.
		const unpaid = new Set(open.map((part) => part.invoiceId));
		const told = new Set(before?.data.seen);
		const seen = ({ key }: Move) =>
			before ? told.has(key) : !unpaid.has(key.split("/").at(-1) ?? "");
		const fresh = moves.filter((move) => !seen(move));
		const news = new Set(fresh.map((move) => move.key));
		const groups = new Map<string, Line>();
		for (const move of fresh) {
			// A charge or payment that came and went in between is nothing to tell.
			const at = groups.get(move.group);
			if (at) at.cents += move.cents;
			else
				groups.set(move.group, {
					on: move.on,
					text: move.text,
					cents: move.cents,
				});
		}
		const undone = new Set(
			fresh.flatMap(({ group }) =>
				group.endsWith("/back") &&
				(groups.get(group)?.cents ?? 0) +
					(groups.get(group.replace("/back", ""))?.cents ?? 0) ===
					0
					? [group, group.replace("/back", "")]
					: [],
			),
		);
		const lines = [...groups]
			.filter(([group, line]) => line.cents && !undone.has(group))
			.map(([, line]) => line)
			.sort((a, b) => a.on.localeCompare(b.on));
		const balance = total(moves.map((move) => move.cents));
		const owed = total(open.map((part) => part.cents));
		return {
			...home,
			since: before?.data.on ?? null,
			opening: total(moves.filter(seen).map((move) => move.cents)),
			lines,
			balance,
			open,
			credit: owed - balance,
			// Beside a payment under way.
			payable: mine.flatMap((bill) =>
				bill.voidEntryId
					? []
					: besides(
							bill.parts,
							held.get(bill.id)?.processing ?? 0,
							order,
							now?.today ?? "",
						)
							.filter((part) => part.remaining > 0)
							.map((part) => ({ ...part, cents: part.remaining })),
			),
			processing: total(mine.map((bill) => held.get(bill.id)?.processing ?? 0)),
			seen: moves.map((move) => move.key),
			late: mine.flatMap((bill) =>
				bill.charges.filter(
					(charge) =>
						!charge.removalId &&
						!charge.carriedFrom &&
						news.has(`late/${charge.id}/${bill.id}`),
				),
			),
		};
	});
	const shown = new Set(
		accounts.flatMap((home) => home.open.map((part) => part.invoiceId)),
	);
	return {
		accounts,
		// Open invoices of former owners, or of no home in use.
		outside: total(
			bills.filter((bill) => !shown.has(bill.id)).map((bill) => bill.remaining),
		),
		dues: [
			...new Set(
				bills.flatMap((bill) =>
					bill.voidEntryId
						? []
						: bill.installments
								.filter((part) => part.remaining > 0)
								.map((part) => part.dueOn),
				),
			),
		].sort(),
		allDues: [
			...new Set(
				bills.flatMap((bill) =>
					bill.voidEntryId ? [] : bill.installments.map((part) => part.dueOn),
				),
			),
		].sort(),
	};
}
export type HomeAccount = Awaited<
	ReturnType<typeof homeAccounts>
>["accounts"][number];
