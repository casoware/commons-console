import { and, eq, isNull, sql } from "drizzle-orm";
import { accessGrants as grants, invoices, user } from "#/db/schema";
import type { Actor } from "../access/access-sql.server";
import {
	type Database,
	dayOf,
	ensure,
	today,
} from "../properties/access.server";
import { homeNames, recordedAddress } from "../properties/address";
import {
	propertyRelationships as l,
	people,
	properties,
} from "../properties/schema";
import type { Method, Rules } from "./model";
import { registration } from "./rights.server";
import {
	votingAuthorities as authorities,
	votingSeats as seats,
} from "./schema";

type Candidate = Pick<
	typeof authorities.$inferSelect,
	"userId" | "personId" | "relationshipId" | "role" | "name"
>;
type Entry = {
	propertyId: string | null;
	boardUser: string | null;
	label: string;
	actors: Candidate[];
};
async function register(db: Database, a: Actor, r: Rules) {
	const byKey = new Map<string, Entry>();
	const cutoff = r.cutoff;
	if (r.electorate === "board") {
		const rows = await db
			.selectDistinct({ id: user.id, name: user.name })
			.from(grants)
			.innerJoin(user, eq(user.id, grants.userId))
			.where(
				and(
					registration(a),
					eq(grants.action, "voting.board"),
					eq(grants.role, "board"),
					isNull(grants.revokedAt),
					sql`${dayOf(grants.startsAt)}::date<=${cutoff} and (${grants.endsAt} is null or ${dayOf(grants.endsAt)}::date>${cutoff}) and ${cutoff}::date<=${today}`,
				),
			);
		for (const row of rows)
			byKey.set(row.id, {
				boardUser: row.id,
				propertyId: null,
				label: row.name,
				actors: [
					{
						name: row.name,
						userId: row.id,
						personId: null,
						relationshipId: null,
						role: "board",
					},
				],
			});
	} else {
		const rows = await db
			.select({
				id: properties.id,
				lot: properties.lotId,
				street: properties.streetAddress,
				relationshipId: l.id,
				role: l.role,
				name: people.name,
				personId: people.id,
				represents: l.representsId,
			})
			.from(l)
			.innerJoin(people, eq(l.personId, people.id))
			.innerJoin(properties, eq(l.propertyId, properties.id))
			.where(
				and(
					registration(a),
					eq(properties.status, "active"),
					sql`${cutoff}::date<=${today} and ${l.startsOn}<=${cutoff} and (${l.endsOn} is null or ${l.endsOn}>${cutoff}) and ${l.role} in ('owner','representative')`,
				),
			);
		const names = homeNames(rows);
		const owners = new Set(
			rows
				.filter((row) => row.role === "owner")
				.map((row) => row.id + row.personId),
		);
		for (const row of rows) {
			if (
				row.role === "representative" &&
				(!r.representatives ||
					!row.represents ||
					!owners.has(row.id + row.represents))
			)
				continue;
			const { id: propertyId, lot, street, represents, ...authority } = row;
			const entry = byKey.get(propertyId) ?? {
				propertyId,
				boardUser: null,
				label: names.get(propertyId) ?? "",
				actors: [] as Candidate[],
			};
			// Accounts are matched to the relationship when the entitlement is used,
			// so one approved after the register was frozen can still exercise it.
			entry.actors.push({ ...authority, userId: null });
			byKey.set(propertyId, entry);
		}
	}
	return [...byKey.values()];
}
// What a person sees on the roll and confirms on a ballot. Entitlements frozen
// before homes were named by address start with the lot ID.
export const entitlement = (seat: {
	propertyId: string | null;
	label: string;
}) => (seat.propertyId ? recordedAddress(seat.label) : seat.label);
// Homes with an installment that was due before the cutoff and is still unpaid
// today. Read only for a contest whose rules ask for it.
async function pastDue(tx: Database, a: Actor, r: Rules) {
	if (r.electorate === "board" || r.standing !== "review") return new Set();
	const rows = await tx
		.select({ propertyId: invoices.propertyId })
		.from(invoices)
		.where(
			and(
				registration(a),
				sql`${invoices.entryId} is not null and ${invoices.voidEntryId} is null and (exists(
 select 1 from jsonb_array_elements(${invoices.installments}) with ordinality as part(item,place)
 where (part.item->>'dueOn')::date<${r.cutoff}::date and (part.item->>'cents')::bigint>coalesce((
  select sum(paid.cents) from receipt_allocation paid join billing_receipt receipt on receipt.id=paid.receipt_id
  where paid.invoice_id=${invoices.id} and paid.position=part.place-1 and receipt.reversal_id is null),0))
 or exists(select 1 from invoice_charge charge where charge.invoice_id=${invoices.id} and charge.removal_id is null and charge.day<${r.cutoff}::date
 and charge.cents>coalesce((select sum(paid.cents) from receipt_allocation paid join billing_receipt receipt on receipt.id=paid.receipt_id
  where paid.invoice_id=${invoices.id} and paid.position=charge.position and receipt.reversal_id is null),0)))`,
			),
		);
	return new Set(rows.map((row) => row.propertyId));
}
function normalized(entries: Entry[]) {
	return entries
		.map((e) =>
			JSON.stringify([
				e.boardUser,
				e.propertyId,
				entitlement(e),
				e.actors
					.map((p) =>
						JSON.stringify([p.role, p.relationshipId, p.personId, p.name]),
					)
					.sort(),
			]),
		)
		.sort();
}
// Freeze one entitlement per property (or named board member), including
// paper-only authorities. Recheck the complete dated register before release.
export async function snapshot(
	tx: Database,
	a: Actor,
	id: string,
	{ rules: r, method }: { rules: Rules; method: Method },
	approve: boolean,
) {
	const expected = await register(tx, a, r);
	ensure(expected.length > 0);
	if (!approve) {
		const owing = await pastDue(tx, a, r);
		for (const { actors, ...entry } of expected) {
			const [seat] = await tx
				.insert(seats)
				.values({
					...entry,
					createdBy: a.userId,
					contestId: id,
					method,
					state:
						(actors.length > 1 && r.joint === "designated") ||
						owing.has(entry.propertyId)
							? "contested"
							: "eligible",
				})
				.returning();
			await tx
				.insert(authorities)
				.values(actors.map((actor) => ({ ...actor, seatId: seat.id })));
		}
		return;
	}
	const previous = await tx
		.select()
		.from(seats)
		.where(and(registration(a), eq(seats.contestId, id)));
	const actors = await tx
		.select({ actor: authorities })
		.from(authorities)
		.innerJoin(seats, eq(seats.id, authorities.seatId))
		.where(and(registration(a), eq(seats.contestId, id)));
	const frozen = normalized(
		previous.map((row) => ({
			...row,
			actors: actors
				.filter((x) => x.actor.seatId === row.id)
				.map((x) => x.actor),
		})),
	);
	ensure(JSON.stringify(frozen) === JSON.stringify(normalized(expected)));
	ensure(
		previous.some((s) => s.state === "eligible") &&
			previous.every((s) => s.state !== "contested"),
	);
}
