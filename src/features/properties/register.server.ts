import { randomUUID } from "node:crypto";
import {
	and,
	asc,
	desc,
	eq,
	exists,
	isNull,
	or,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import { documentVersions } from "#/db/schema";
import { type Actor, can, under } from "#/features/access/access.server";
import { linkDue } from "#/features/access/review.server";
import {
	attachable,
	visibleVersion,
} from "#/features/documents/publications.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { refusalText } from "#/lib/fault.server";
import {
	type Database,
	endAccess,
	ensure,
	homeAddress,
	mayRegister,
	registerRefused,
	today,
} from "./access.server";
import { sortHomes } from "./address";
import { delivery } from "./households.server";
import { rosterInput } from "./input";
import { inOrder, overlaps, start } from "./interval";
import { mayMerge } from "./merge.server";
import { keepPreferences } from "./preferences.server";
import {
	propertyRelationships as links,
	people,
	properties,
	propertyRecords as records,
} from "./schema";
import { mayTransfer } from "./transfer.server";

type Link = typeof links.$inferSelect;
function occupied(row: Pick<Link, "role" | "residence">) {
	return (
		row.role === "occupant" ||
		row.role === "tenant" ||
		row.residence === "resident"
	);
}
export function validateLink(
	next: Link,
	existing: Link[],
	individual: boolean,
) {
	ensure(
		inOrder(next),
		next.role === "owner"
			? "The end date cannot be before the start date."
			: "End date must follow start date.",
	);
	ensure(
		(next.role === "vacancy") === !next.personId,
		"Choose a person for the relationship.",
	);
	ensure(
		(next.role === "representative") === !!next.representsId,
		"Select the owner being represented.",
	);
	ensure(
		next.role === "owner" || next.residence === "unknown",
		"Only an owner has a residence setting.",
	);
	ensure(
		individual ||
			!(
				next.residence === "resident" ||
				next.role === "occupant" ||
				next.role === "representative"
			),
		"Choose an individual for this relationship.",
	);
	if (next.role === "representative") {
		ensure(
			next.personId !== next.representsId,
			"A representative must be a different person.",
		);
		ensure(
			existing.some(
				(row) =>
					row.role === "owner" &&
					row.personId === next.representsId &&
					start(row) <= start(next) &&
					(!row.endsOn || (next.endsOn && row.endsOn >= next.endsOn)),
			),
			"Choose an owner whose dates cover this appointment.",
		);
	}
	for (const row of existing) {
		if (!overlaps(row, next)) continue;
		ensure(
			row.role !== next.role ||
				row.personId !== next.personId ||
				row.representsId !== next.representsId,
			"This relationship already covers part of that period.",
		);
		ensure(
			!(
				(row.role === "vacancy" && occupied(next)) ||
				(next.role === "vacancy" && occupied(row))
			),
			"Vacancy and occupancy cannot overlap. End the earlier record first.",
		);
	}
}

const lotTaken = "That lot ID is already registered.";
export function createRegister(db: Database) {
	const view = (actor: Actor, column: SQLWrapper) =>
		can(actor, "properties.view", { propertyId: sql`${column}::text` });
	const edit = (actor: Actor, column: SQLWrapper) =>
		can(actor, "properties.correct", { propertyId: sql`${column}::text` });
	const personVisible = (actor: Actor) =>
		or(
			can(actor, "properties.view"),
			exists(
				db
					.select({ id: links.id })
					.from(links)
					.where(
						and(eq(links.personId, people.id), view(actor, links.propertyId)),
					),
			),
		);
	async function read(actor: Actor, propertyId?: string) {
		const [grants] = await db
			.select({
				all: can(actor, "properties.view"),
				today: sql<string>`to_char(${today},'YYYY-MM-DD')`,
				correct: can(actor, "properties.correct"),
				merge: mayMerge(actor),
				register: mayRegister(actor),
			})
			.from(sql`(values(1)) as scope`);
		const lots = await db
			.select({
				id: properties.id,
				lotId: properties.lotId,
				streetAddress: properties.streetAddress,
				mailingAddress: properties.mailingAddress,
				section: properties.section,
				status: properties.status,
				revision: properties.revision,
				canEdit: edit(actor, properties.id),
				canTransfer: mayTransfer(actor, properties.id),
				canInvite: can(actor, "properties.invite", {
					propertyId: properties.id,
				}),
				canApprove: can(actor, "properties.approve", {
					propertyId: properties.id,
				}),
			})
			.from(properties)
			.where(view(actor, properties.id))
			.orderBy(asc(properties.lotId));
		ensure(grants.all || lots.length);
		const parties = await db
			.select({
				id: people.id,
				name: people.name,
				kind: people.kind,
				email: people.email,
				phone: people.phone,
				mailingAddress: people.mailingAddress,
				revision: people.revision,
				// Only a home this actor may see can stand in for the address.
				homeAddress: homeAddress({ seen: (home) => view(actor, home) }),
			})
			.from(people)
			.where(personVisible(actor))
			.orderBy(asc(people.name), asc(people.id));
		const relationships = await db
			.select({
				id: links.id,
				personId: links.personId,
				propertyId: links.propertyId,
				role: links.role,
				representsId: links.representsId,
				residence: links.residence,
				startsOn: links.startsOn,
				endsOn: links.endsOn,
				expectedEnd: links.expectedEnd,
				due: linkDue,
			})
			.from(links)
			.where(view(actor, links.propertyId))
			.orderBy(sql`${links.startsOn} desc nulls last`, asc(links.id));
		const history = propertyId
			? await db
					.select({
						id: records.id,
						kind: records.kind,
						summary: records.summary,
						relationshipId: records.relationshipId,
						occurredOn: records.occurredOn,
						documentVersionId: documentVersions.id,
						documentName: documentVersions.name,
						version: documentVersions.version,
					})
					.from(records)
					.leftJoin(
						documentVersions,
						eq(records.documentVersionId, documentVersions.id),
					)
					.where(
						and(
							eq(records.propertyId, propertyId),
							view(actor, records.propertyId),
							or(
								isNull(records.documentVersionId),
								visibleVersion(actor, "property"),
							),
						),
					)
					.orderBy(desc(records.occurredOn), desc(records.createdAt))
			: [];
		const evidence = propertyId
			? await db
					.select({
						id: documentVersions.id,
						name: documentVersions.name,
						version: documentVersions.version,
					})
					.from(documentVersions)
					.where(
						and(
							attachable(actor, "property"),
							can(actor, "properties.view", { propertyId }),
							can(actor, "properties.correct", { propertyId }),
						),
					)
					.orderBy(asc(documentVersions.name), desc(documentVersions.version))
			: [];
		return {
			lots: sortHomes(lots, (lot) => lot.streetAddress),
			...(await delivery(db, actor, propertyId)),
			parties,
			relationships,
			history,
			evidence,
			manageAll: grants.all && grants.correct,
			canMerge: grants.merge,
			canRegister: grants.register,
			today: grants.today,
		};
	}

	async function save(actor: Actor, raw: unknown) {
		const parsed = rosterInput.safeParse(raw);
		if (!parsed.success)
			return {
				ok: false as const,
				message: "Check all required fields, dates and contact details.",
			};
		const input = parsed.data;
		try {
			return await db.transaction(async (tx) => {
				const propertyId = "propertyId" in input ? input.propertyId : undefined;
				const acting = under(actor, "properties.correct", { propertyId });
				if (propertyId) {
					const [lot] = await tx
						.select({
							status: properties.status,
							register: mayRegister(actor),
						})
						.from(properties)
						.where(
							and(
								eq(properties.id, propertyId),
								view(actor, properties.id),
								edit(actor, properties.id),
							),
						)
						.for("update");
					ensure(lot);
					ensure(
						input.action !== "editProperty" ||
							input.status === lot.status ||
							lot.register,
						registerRefused,
					);
				} else {
					const [rights] = await tx
						.select({
							allowed:
								input.action === "addProperty"
									? mayRegister(actor)
									: sql<boolean>`${can(actor, "properties.view")} and ${can(actor, "properties.correct")}`,
						})
						.from(sql`(values(1)) as scope`);
					ensure(
						rights.allowed,
						input.action === "addProperty" ? registerRefused : undefined,
					);
				}
				async function audit(
					subject: string,
					id: string,
					action: string,
					details: Record<string, string | null> = {},
				): Promise<{ ok: true; id: string; message?: string }> {
					await appendAuditEvent(tx, {
						action,
						actor: createAuditActor("user", actor.userId),
						subject: createAuditSubject(subject, id),
						outcome: "success",
						metadata: {
							officeId: acting.officeId ?? null,
							propertyId: propertyId ?? null,
							...details,
						},
					});
					return { ok: true, id };
				}
				const id = randomUUID();
				const createdBy = actor.userId;
				const stale = "Someone changed this record. Reload before saving.";
				if (input.action === "addProperty") {
					const { action, ...values } = input;
					const [saved] = await tx
						.insert(properties)
						.values({ id, createdBy, ...values })
						.onConflictDoNothing()
						.returning({ id: properties.id });
					ensure(saved, lotTaken);
					return audit("property", id, "property.create");
				}
				if (input.action === "editProperty") {
					const { action, revision, propertyId, ...values } = input;
					const [saved] = await tx
						.update(properties)
						.set({ ...values, revision: revision + 1 })
						.where(
							and(
								eq(properties.id, propertyId),
								eq(properties.revision, revision),
								edit(actor, properties.id),
							),
						)
						.returning({ id: properties.id });
					ensure(saved, stale);
					return audit("property", propertyId, "property.correct");
				}
				if (input.action === "correctLot") {
					const { lotId, reason, revision } = input;
					// Nothing refers to a home by its lot ID. Every reference uses the
					// record's own key, and issued papers keep the text they were given.
					const [before] = await tx
						.select({ lotId: properties.lotId })
						.from(properties)
						.where(
							and(
								eq(properties.id, input.propertyId),
								edit(actor, properties.id),
							),
						);
					ensure(before);
					ensure(before.lotId !== lotId, "Enter a different lot ID.");
					const [saved] = await tx
						.update(properties)
						.set({ lotId, revision: revision + 1 })
						.where(
							and(
								eq(properties.id, input.propertyId),
								eq(properties.revision, revision),
								edit(actor, properties.id),
							),
						)
						.returning({ id: properties.id });
					ensure(saved, stale);
					return audit("property", input.propertyId, "property.lot", {
						previous: before.lotId,
						current: lotId,
						reason,
					});
				}
				if (input.action === "addPerson") {
					const { action, ...values } = input;
					await tx.insert(people).values({ id, createdBy, ...values });
					return audit("person", id, "person.create");
				}
				if (input.action === "editContact") {
					const { action, personId, revision, ...values } = input;
					const [saved] = await tx
						.update(people)
						.set({ ...values, revision: revision + 1 })
						.where(
							and(
								eq(people.id, personId),
								eq(people.revision, revision),
								can(actor, "properties.correct"),
							),
						)
						.returning({ id: people.id });
					ensure(saved, stale);
					const message = await keepPreferences(tx, personId, createdBy);
					return {
						...(await audit("person", personId, "person.contact")),
						message,
					};
				}
				const existing = await tx
					.select()
					.from(links)
					.where(
						and(
							eq(links.propertyId, input.propertyId),
							view(actor, links.propertyId),
						),
					);
				const [{ date }] = (
					await tx.execute<{ date: string }>(sql`select ${today}::text as date`)
				).rows;
				if (input.action === "expectEnd") {
					const row = existing.find((row) => row.id === input.relationshipId);
					ensure(row && row.role !== "vacancy");
					ensure(!row.endsOn, "This relationship has ended.");
					ensure(
						!input.expectedEnd ||
							(input.expectedEnd > date &&
								input.expectedEnd > (row.startsOn ?? "")),
						"Choose a day after today. If the relationship ended already, end it instead.",
					);
					const [updated] = await tx
						.update(links)
						.set({ expectedEnd: input.expectedEnd, remindedAt: null })
						.where(
							and(
								eq(links.propertyId, input.propertyId),
								eq(links.id, row.id),
								edit(actor, links.propertyId),
								isNull(links.endsOn),
							),
						)
						.returning({ id: links.id });
					ensure(updated);
					return audit("relationship", row.id, "relationship.expect", {
						previous: row.expectedEnd,
						current: input.expectedEnd,
					});
				}
				if (input.action === "endRelationship") {
					const row = existing.find((row) => row.id === input.relationshipId);
					ensure(row);
					// An end is a fact that somebody records. A plan takes no access away.
					ensure(
						row.role === "vacancy" || input.endsOn <= date,
						"Choose today or an earlier day. For a later day, set the expected end. Nothing ends by itself then.",
					);
					ensure(
						!row.endsOn && inOrder({ ...row, endsOn: input.endsOn }),
						row.role === "owner"
							? "Choose an end date on or after the start of an open ownership."
							: "Choose an end date after the start of an open relationship.",
					);
					if (row.role === "owner") {
						ensure(
							!existing.some(
								(rep) =>
									rep.representsId === row.personId &&
									overlaps(row, rep) &&
									(!rep.endsOn || rep.endsOn > input.endsOn),
							),
							"End the representative’s appointment before ending ownership.",
						);
					}
					const [updated] = await tx
						.update(links)
						.set({ endsOn: input.endsOn })
						.where(
							and(
								eq(links.propertyId, input.propertyId),
								eq(links.id, row.id),
								edit(actor, links.propertyId),
								isNull(links.endsOn),
							),
						)
						.returning({ id: links.id });
					ensure(updated);
					await endAccess(tx, row.id, input.endsOn);
					return audit("relationship", row.id, "relationship.end");
				}
				if (input.documentVersionId) {
					const [version] = await tx
						.select({ id: documentVersions.id })
						.from(documentVersions)
						.where(
							and(
								eq(documentVersions.id, input.documentVersionId),
								attachable(actor, "property"),
							),
						)
						.for("share");
					ensure(version, "Select an accessible document version.");
				}
				if (input.action === "addRecord") {
					const { action, ...values } = input;
					ensure(
						!input.relationshipId ||
							existing.some((row) => row.id === input.relationshipId),
					);
					ensure(
						input.kind !== "evidence" || input.documentVersionId,
						"Choose an evidence document.",
					);
					await tx.insert(records).values({ id, createdBy, ...values });
					return audit("property-record", id, "property.record");
				}
				const { action, documentVersionId, endsOn, ...rest } = input;
				// A lease that runs until a later day is still to be ended by a person.
				const planned = endsOn && endsOn > date && input.role !== "vacancy";
				const values = {
					...rest,
					endsOn: planned ? null : endsOn,
					expectedEnd: planned ? endsOn : null,
				};
				let individual = false;
				if (input.personId) {
					const [person] = await tx
						.select({ kind: people.kind })
						.from(people)
						.where(and(eq(people.id, input.personId), personVisible(actor)));
					ensure(person);
					individual = person.kind === "individual";
				}
				const row = { id, createdBy, ...values };
				ensure(
					!planned || endsOn > input.startsOn,
					"End date must follow start date.",
				);
				validateLink(
					{ ...row, remindedAt: null, createdAt: new Date() },
					existing,
					individual,
				);
				await tx.insert(links).values(row);
				if (documentVersionId) {
					await tx.insert(records).values({
						id: randomUUID(),
						createdBy,
						propertyId: input.propertyId,
						relationshipId: id,
						documentVersionId,
						kind: "evidence",
						summary: "Relationship evidence",
						occurredOn: input.startsOn,
					});
				}
				return audit("relationship", id, "relationship.record");
			});
		} catch (error) {
			const cause = error instanceof Error ? error.cause : undefined;
			return {
				ok: false as const,
				message:
					(cause as { constraint?: string } | undefined)?.constraint ===
					"property_lot_idx"
						? lotTaken
						: refusalText(
								error,
								"Could not save the record. Refresh and try again.",
							),
			};
		}
	}
	return { read, save };
}
