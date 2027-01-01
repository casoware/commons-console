import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import {
	archiveRecords as archive,
	contactChoices,
	deliveryContacts,
	people,
	properties,
	propertyRelationships,
	rosterPreviews,
} from "#/db/schema";
import { fingerprint } from "../billing/context.server";
import { type Batch, type Context, empty } from "./batch.server";
import { key } from "./cells";
import { check } from "./files.server";
import { evaluate } from "./preview.server";

const adds = {
	owner: "Adds an owner",
	tenant: "Adds a tenant",
	occupant: "Adds a resident",
};

export async function roster(c: Context): Promise<Batch> {
	const { tx, a, options, data, allowed, created, today } = c;
	const { plan } = options;
	check(plan.type === "roster");
	const [preview] = await tx
		.select()
		.from(rosterPreviews)
		.where(
			and(
				allowed,
				eq(rosterPreviews.sourceId, options.sourceId),
				eq(rosterPreviews.id, plan.previewId),
			),
		)
		.for("share");
	check(
		preview?.confirmedAt && preview.controls,
		"Confirm the reviewed rows first.",
	);
	const current = await evaluate(tx, a, preview, data);
	check(
		!current.changed &&
			!current.unresolved &&
			fingerprint(preview.controls) === fingerprint(current.controls),
		"The roster changed since you confirmed these rows. Review them again.",
	);
	const rows = current.rows.filter((r) => r.decision?.kind !== "skip");
	check(rows.length, "No rows selected.");
	const totals = {
		...empty(),
		rows: rows.length,
		lots: current.controls.lots,
		people: current.controls.people,
		unowned: current.controls.unowned,
		skipped: current.controls.skipped,
	};
	const category = (row: (typeof rows)[number]) =>
		!row.name ? "home" : row.relation === "owner" ? "owner" : "resident";
	for (const row of rows)
		totals.counts[category(row)] = (totals.counts[category(row)] ?? 0) + 1;
	const homes = new Set<string>();
	const outcomes = current.rows.map((row) => {
		const first = !row.propertyId && !homes.has(key(row.lot));
		if (row.decision?.kind !== "skip") homes.add(key(row.lot));
		return {
			row: row.number,
			label: [row.street, row.name].filter(Boolean).join(" · "),
			outcome:
				row.decision?.kind === "skip"
					? `Left out · ${row.decision.reason}`
					: [
							first && `New home, lot ${row.lot}`,
							!row.name
								? first
									? "No owner yet"
									: "Home already listed"
								: row.present
									? "Already on the roster"
									: row.relation && adds[row.relation],
						]
							.filter(Boolean)
							.join(" · "),
			notes: row.notes,
			issues: [],
		};
	});
	async function write(runId: string) {
		const createdBy = a.userId;
		const lots = new Map<string, string>(),
			parties = new Map<string, string>();
		const known = rows.flatMap((r) => (r.propertyId ? [r.propertyId] : []));
		const billed = new Set(
			preview.layout.recipients && known.length
				? (
						await tx
							.select({ id: deliveryContacts.propertyId })
							.from(deliveryContacts)
							.where(
								and(
									allowed,
									eq(deliveryContacts.primary, true),
									inArray(deliveryContacts.propertyId, known),
								),
							)
					).map((r) => r.id)
				: [],
		);
		const revisions = new Map(
			current.contacts.map((p) => [p.id, p.revision] as const),
		);
		for (const row of rows) {
			let propertyId = row.propertyId ?? lots.get(key(row.lot));
			if (!propertyId) {
				propertyId = randomUUID();
				await tx.insert(properties).values({
					id: propertyId,
					lotId: row.lot,
					streetAddress: row.street,
					status: "active",
					createdBy,
				});
				lots.set(key(row.lot), propertyId);
				created.homes.push(propertyId);
			}
			let personId = row.present;
			if (row.name && !personId) {
				check(row.relation && row.kind && row.startsOn);
				personId = row.match ?? parties.get(row.person) ?? null;
				const added = !personId;
				if (!personId) {
					personId = randomUUID();
					await tx.insert(people).values({
						id: personId,
						name: row.name,
						kind: row.kind,
						email: row.email || null,
						phone: row.phone || null,
						mailingAddress: row.mailing || null,
						createdBy,
					});
					parties.set(row.person, personId);
					created.people.push(personId);
				}
				if (row.preference && added) {
					const [choice] = await tx
						.insert(contactChoices)
						.values({
							personId,
							revision: revisions.get(personId) ?? 1,
							postal: row.preference !== "email",
							emailNotice: row.preference !== "postal",
							shareName: false,
							shareEmail: false,
							sharePhone: false,
							shareAddress: false,
							createdBy,
						})
						.returning({ id: contactChoices.id });
					created.choices.push(choice.id);
				}
				const relationshipId = randomUUID();
				await tx.insert(propertyRelationships).values({
					id: relationshipId,
					personId,
					propertyId,
					role: row.relation,
					residence: "unknown",
					startsOn: row.startsOn,
					createdBy,
				});
				created.links.push(relationshipId);
				if (
					preview.layout.recipients &&
					row.relation === "owner" &&
					!billed.has(propertyId)
				) {
					await tx
						.insert(deliveryContacts)
						.values({ relationshipId, propertyId, primary: true, createdBy });
					created.recipients.push(relationshipId);
					billed.add(propertyId);
				}
			}
			await tx.insert(archive).values({
				runId,
				category: category(row),
				external: row.source,
				row: row.number,
				label: row.name || row.street,
				day: row.startsOn ?? today,
				details: row.street,
				lot: row.lot,
				person: row.name ? row.person : null,
				personId,
				propertyId,
			});
		}
	}
	return {
		totals,
		rows: outcomes,
		blockers: [],
		write,
		financial: false,
		signature: current.snapshot,
	};
}
