import { and, eq, isNull, sql } from "drizzle-orm";
import { accessGrants as grants, user } from "#/db/schema";
import type { Actor } from "../access/access-sql.server";
import {
	type Database,
	ensure,
	today,
	zone,
} from "../properties/access.server";
import {
	invitations as i,
	propertyRelationships as l,
	people,
	properties,
} from "../properties/schema";
import type { Rules } from "./model";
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
					sql`(${grants.startsAt} at time zone ${zone})::date<=${cutoff} and (${grants.endsAt} is null or (${grants.endsAt} at time zone ${zone})::date>${cutoff}) and ${cutoff}::date<=${today}`,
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
				propertyId: properties.id,
				lot: properties.lotId,
				address: properties.streetAddress,
				relationshipId: l.id,
				role: l.role,
				name: people.name,
				personId: people.id,
				represents: l.representsId,
				userId: i.userId,
			})
			.from(l)
			.innerJoin(people, eq(l.personId, people.id))
			.innerJoin(properties, eq(l.propertyId, properties.id))
			.leftJoin(
				i,
				and(
					eq(i.relationshipId, l.id),
					isNull(i.revokedAt),
					sql`${i.approvedAt} is not null`,
				),
			)
			.where(
				and(
					registration(a),
					eq(properties.status, "active"),
					sql`${cutoff}::date<=${today} and ${l.startsOn}<=${cutoff} and (${l.endsOn} is null or ${l.endsOn}>${cutoff}) and ${l.role} in ('owner','representative')`,
				),
			);
		const owners = new Set(
			rows
				.filter((row) => row.role === "owner")
				.map((row) => row.propertyId + row.personId),
		);
		for (const row of rows) {
			if (
				row.role === "representative" &&
				(!r.representatives ||
					!row.represents ||
					!owners.has(row.propertyId + row.represents))
			)
				continue;
			const { propertyId, lot, address, represents, ...authority } = row;
			const entry = byKey.get(propertyId) ?? {
				propertyId,
				boardUser: null,
				label: `${lot} · ${address}`,
				actors: [] as Candidate[],
			};
			entry.actors.push(authority);
			byKey.set(propertyId, entry);
		}
	}
	return [...byKey.values()];
}
function normalized(entries: Entry[]) {
	return entries
		.map((e) =>
			JSON.stringify([
				e.boardUser,
				e.propertyId,
				e.label,
				e.actors
					.map((p) =>
						JSON.stringify([
							p.role,
							p.relationshipId,
							p.personId,
							p.name,
							p.userId,
						]),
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
	r: Rules,
	approve: boolean,
) {
	const expected = await register(tx, a, r);
	ensure(expected.length > 0);
	if (!approve) {
		for (const { actors, ...entry } of expected) {
			const [seat] = await tx
				.insert(seats)
				.values({
					...entry,
					createdBy: a.userId,
					contestId: id,
					state:
						actors.length > 1 && r.joint === "designated"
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
