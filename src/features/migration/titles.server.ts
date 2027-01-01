import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
	deliveryContacts,
	invitations,
	invoices,
	propertyRelationships as links,
	people,
	titleDecisionLinks,
	titleDecisions,
} from "#/db/schema";
import { fingerprint } from "../billing/context.server";
import { displayDay } from "../ownership/model";
import { compareNames } from "../ownership/names";
import { readTitles } from "../ownership/titles.server";
import { RegisterError } from "../properties/access.server";
import { shortAddress } from "../properties/address";
import { validateLink } from "../properties/register.server";
import { endOwnership } from "../properties/transfer.server";
import { type Batch, type Context, empty } from "./batch.server";
import { key } from "./cells";
import { check } from "./files.server";
import type { Outcome } from "./history-model";

type Link = typeof links.$inferSelect;
// Changes the roster after recorded transfers, one reviewed decision for each
// home. Ownership starts and ends on the day of the deed that proves it.
export async function titles(c: Context): Promise<Batch> {
	const { tx, a, allowed, created, options } = c;
	const { plan } = options;
	check(plan.type === "titles");
	const ids = plan.homes.map((h) => h.home);
	const state = new Map(
		(await readTitles(tx, () => allowed, ids)).map((h) => [h.id, h]),
	);
	const existing = await tx
		.select()
		.from(links)
		.where(and(allowed, inArray(links.propertyId, ids)))
		.orderBy(asc(links.id));
	const roster = await tx
		.select({
			id: people.id,
			name: people.name,
			kind: people.kind,
			revision: people.revision,
		})
		.from(people)
		.where(allowed)
		.orderBy(asc(people.id));
	const byId = new Map(roster.map((p) => [p.id, p]));
	const totals = empty();
	const rows: Outcome[] = [];
	const decisions: (typeof titleDecisions.$inferInsert & { id: string })[] = [];
	const evidence: (typeof titleDecisionLinks.$inferInsert)[] = [];
	const ends: { home: string; on: string; links: Link[] }[] = [];
	const newLinks: Link[] = [];
	// One new person for each name, also when they bought two homes.
	const newPeople = new Map<
		string,
		{
			id: string;
			name: string;
			kind: "individual" | "trust" | "entity";
			mailingAddress: string | null;
		}
	>();
	for (const [i, choice] of plan.homes.entries()) {
		const home = state.get(choice.home);
		const issues: string[] = [];
		const notes: string[] = [];
		const row = i + 1;
		const label = home ? shortAddress(home.street) : "Unknown home";
		const add = (outcome: string) =>
			rows.push({ row, label, outcome, notes, issues });
		const last = home?.title.last;
		if (!home || last?.id !== choice.transfer) {
			issues.push("The record of title changed. Review this home again");
			add("");
			continue;
		}
		if (home.title.state !== "differs") {
			issues.push("The roster already agrees with the record of title");
			add("");
			continue;
		}
		const decision = {
			id: randomUUID(),
			propertyId: home.id,
			transferId: last.id,
			actorId: a.userId,
			officeId: a.officeId ?? null,
			runId: "",
		};
		if ("keep" in choice) {
			decisions.push({ ...decision, action: "kept", reason: choice.keep });
			totals.counts.kept = (totals.counts.kept ?? 0) + 1;
			add(`Roster stays · ${choice.keep}`);
			continue;
		}
		const chain = new Map(home.transfers.map((t) => [t.id, t]));
		// The relationships of the home as they will be, to check each new one.
		let after = existing.filter((l) => l.propertyId === home.id);
		const words: string[] = [];
		const attempt = (next: Omit<Link, "createdAt">, individual: boolean) => {
			const link = { ...next, createdAt: new Date() };
			try {
				validateLink(link, after, individual);
			} catch (error) {
				if (!(error instanceof RegisterError)) throw error;
				issues.push(error.message);
				return;
			}
			after.push(link);
			newLinks.push(link);
			return link;
		};
		const base = (on: string) => ({
			id: randomUUID(),
			propertyId: home.id,
			startsOn: on,
			endsOn: null,
			createdBy: a.userId,
		});
		const incoming: { personId: string; kind: string; on: string }[] = [];
		const late = (on: string, transfer: string) => {
			if (on > c.today) issues.push("A date is in the future");
			if (!chain.has(transfer)) issues.push("Choose the transfer again");
		};
		for (const end of choice.ends) {
			const link = after.find(
				(l) => l.id === end.link && home.roster.some((r) => r.id === l.id),
			);
			const name = home.roster.find((r) => r.id === end.link)?.name;
			if (!link || !name) {
				issues.push("An owner on the roster changed. Review this home again");
				continue;
			}
			late(end.on, end.transfer);
			const both = after.filter(
				(l) =>
					l.id === link.id ||
					(l.representsId === link.personId &&
						l.role === "representative" &&
						(!l.endsOn || l.endsOn > c.today)),
			);
			if (both.some((l) => (l.startsOn ?? "") >= end.on)) {
				issues.push(
					`${name} owns the home since ${displayDay(link.startsOn)}. Choose a later end date`,
				);
				continue;
			}
			after = after.map((l) =>
				both.includes(l) ? { ...l, endsOn: end.on } : l,
			);
			ends.push({ home: home.id, on: end.on, links: both });
			for (const l of both)
				evidence.push({
					decisionId: decision.id,
					relationshipId: l.id,
					transferId: end.transfer,
					change: "ends",
				});
			words.push(`${name} ends ${displayDay(end.on)}`);
		}
		for (const start of choice.starts) {
			late(start.on, start.transfer);
			const same = roster.filter((p) => compareNames(p.name, start.name));
			let personId = start.match;
			if (start.match && !byId.has(start.match)) {
				issues.push("A person on the roster changed. Review this home again");
				continue;
			}
			if (!start.match) {
				if (same.length && !start.separate) {
					issues.push(
						`${same[0].name} is already on the roster. Say whether ${start.name} is the same person`,
					);
					continue;
				}
				const at = `${start.kind} ${key(start.name)}`;
				const mailing = chain.get(start.transfer)?.mailing ?? null;
				const person = newPeople.get(at) ?? {
					id: randomUUID(),
					name: start.name,
					kind: start.kind,
					mailingAddress: mailing,
				};
				newPeople.set(at, person);
				personId = person.id;
			}
			if (!personId) continue;
			const kind = start.match
				? (byId.get(start.match)?.kind ?? "individual")
				: start.kind;
			const link = attempt(
				{
					...base(start.on),
					personId,
					representsId: null,
					role: "owner",
					residence: "unknown",
				},
				kind === "individual",
			);
			if (!link) continue;
			incoming.push({ personId, kind, on: start.on });
			evidence.push({
				decisionId: decision.id,
				relationshipId: link.id,
				transferId: start.transfer,
				change: "starts",
			});
			words.push(
				`${start.match ? byId.get(start.match)?.name : start.name} starts ${displayDay(start.on)}`,
			);
		}
		for (const end of choice.ends) {
			if (!end.stay) continue;
			const gone = existing.find((l) => l.id === end.link);
			const person = gone?.personId ? byId.get(gone.personId) : undefined;
			if (!person) continue;
			const entities = incoming.filter((p) => p.kind !== "individual");
			if (end.stay === "representative" && !entities.length)
				issues.push("Only a new trust or company can have a representative");
			for (const principal of end.stay === "representative"
				? entities
				: [null]) {
				const on = principal && principal.on > end.on ? principal.on : end.on;
				const link = attempt(
					{
						...base(on),
						personId: person.id,
						representsId: principal?.personId ?? null,
						role: principal ? "representative" : "occupant",
						residence: "unknown",
					},
					person.kind === "individual",
				);
				if (link)
					evidence.push({
						decisionId: decision.id,
						relationshipId: link.id,
						transferId: end.transfer,
						change: "starts",
					});
			}
			words.push(
				end.stay === "occupant"
					? `${person.name} stays as resident`
					: `${person.name} represents the new owner`,
			);
		}
		if (!choice.ends.length && !choice.starts.length)
			issues.push("Nothing changes. Keep the roster and give a reason");
		if (
			!after.some(
				(l) => l.role === "owner" && (!l.endsOn || l.endsOn > c.today),
			)
		)
			issues.push("The home would have no owner");
		decisions.push({ ...decision, action: "applied", reason: null });
		totals.counts.applied = (totals.counts.applied ?? 0) + 1;
		add(words.join(". "));
	}
	const endedIds = ends.flatMap((e) => e.links.map((l) => l.id));
	// Undoing the batch gives back the ownership, not these.
	const [{ n: accounts }] = await tx
		.select({
			n: sql<number>`count(distinct ${invitations.userId})::int`,
		})
		.from(invitations)
		.where(
			and(
				allowed,
				inArray(invitations.relationshipId, endedIds),
				isNull(invitations.revokedAt),
			),
		);
	const contacts = await tx
		.select({ id: deliveryContacts.relationshipId })
		.from(deliveryContacts)
		.where(and(allowed, inArray(deliveryContacts.relationshipId, endedIds)))
		.orderBy(asc(deliveryContacts.relationshipId));
	const warnings: string[] = [];
	const several = (n: number, one: string, many: string) =>
		`${n} ${n === 1 ? one : many}`;
	if (accounts)
		warnings.push(
			`${several(accounts, "resident account loses", "resident accounts lose")} access to a home. Automatic payments from ${accounts === 1 ? "it" : "them"} stop. An undo does not bring these back.`,
		);
	if (contacts.length)
		warnings.push(
			`${several(contacts.length, "billing contact ends", "billing contacts end")}. Choose the new one in Properties.`,
		);
	let billed = 0;
	for (const { home, on, links: gone } of ends) {
		const [{ n }] = await tx
			.select({ n: sql<number>`count(*)::int` })
			.from(invoices)
			.where(
				and(
					allowed,
					eq(invoices.propertyId, home),
					inArray(
						invoices.payerId,
						gone.flatMap((l) => l.personId ?? []),
					),
					sql`${invoices.issueDate}>=${on}`,
				),
			);
		billed += n;
	}
	if (billed)
		warnings.push(
			`${several(billed, "invoice dated", "invoices dated")} after the transfer ${billed === 1 ? "names" : "name"} a former owner. ${billed === 1 ? "It stays as it is." : "They stay as they are."} Correct ${billed === 1 ? "it" : "them"} in Billing.`,
		);
	totals.rows = plan.homes.length;
	totals.lots = totals.counts.applied ?? 0;
	totals.people = newPeople.size;
	const fresh = new Set(newLinks.map((l) => l.id));
	return {
		totals,
		rows,
		blockers: rows.flatMap((r) =>
			r.issues.map((issue) => `${r.label}: ${issue}`),
		),
		warnings,
		financial: false,
		signature: fingerprint({
			rows,
			existing: existing.map((l) => [l.id, l.startsOn, l.endsOn]),
			roster,
			contacts,
			titles: [...state.values()].map((h) => [
				h.id,
				h.transfers.map((t) => [t.id, t.revision, t.sources.length]),
			]),
			fresh: fresh.size,
		}),
		write: async (runId) => {
			const author = { createdBy: a.userId };
			if (newPeople.size)
				await tx
					.insert(people)
					.values([...newPeople.values()].map((p) => ({ ...p, ...author })));
			// New roles first: a person who stays keeps what the new role allows.
			if (newLinks.length)
				await tx
					.insert(links)
					.values(newLinks.map(({ createdAt: _createdAt, ...l }) => l));
			created.people = [...newPeople.values()].map((p) => p.id);
			created.links = [...fresh];
			created.ended = [];
			for (const { home, on, links: gone } of ends) {
				const removed = await endOwnership(
					tx,
					a.userId,
					allowed,
					home,
					gone,
					on,
				);
				for (const link of gone) {
					const contact = removed.find((r) => r.relationshipId === link.id);
					created.ended.push({
						id: link.id,
						on,
						until: link.endsOn,
						...(contact && {
							contact: {
								primary: contact.primary,
								createdBy: contact.createdBy,
								createdAt: contact.createdAt.toISOString(),
							},
						}),
					});
				}
			}
			await tx
				.insert(titleDecisions)
				.values(decisions.map((d) => ({ ...d, runId })));
			if (evidence.length) await tx.insert(titleDecisionLinks).values(evidence);
		},
	};
}
