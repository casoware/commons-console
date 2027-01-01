import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
	deliveryContacts,
	invitations,
	invoices,
	propertyRelationships as links,
	ownershipNames,
	people,
	titleDecisionLinks,
	titleDecisions,
} from "#/db/schema";
import { under } from "#/features/access/access-sql.server";
import { fingerprint } from "../billing/context.server";
import { displayDay } from "../ownership/model";
import { type Compare, judge, nameKey, sameName } from "../ownership/names";
import { readTitles } from "../ownership/titles.server";
import { RegisterError } from "../properties/access.server";
import { shortAddress } from "../properties/address";
import { inOrder } from "../properties/interval";
import { validateLink } from "../properties/register.server";
import { endOwnership } from "../properties/transfer.server";
import { type Batch, type Context, empty } from "./batch.server";
import { key } from "./cells";
import { check } from "./files.server";
import type { Outcome } from "./history-model";
import type { TitleChoice } from "./public-model";

type Link = typeof links.$inferSelect;
type Named = Pick<
	Exclude<TitleChoice, { keep: string }>["starts"][number],
	"name" | "kind" | "match" | "separate" | "as"
>;
// Changes the roster after recorded transfers, one reviewed decision for each
// home. Ownership starts and ends on the day of the deed that proves it.
export async function titles(c: Context): Promise<Batch> {
	const { tx, allowed, created, options } = c;
	const a = under(c.a, "migration.manage");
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
	const pastLinks: string[] = [];
	const corrected: { home: string; on: string; link: Link }[] = [];
	// What the reviews said about names, so that no later file asks again.
	const answers = new Map<string, typeof ownershipNames.$inferInsert>();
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
		const [tie] = home.title.ties.filter((t) => t.unclear);
		if (home.title.state === "unclear") {
			issues.push(
				`The order of the deeds of ${displayDay(tie?.day ?? null)} is unclear. Set it first`,
			);
			add("");
			continue;
		}
		const differs = home.title.state === "differs";
		// Older deeds can add to the roster although it agrees with the newest.
		const now =
			"keep" in choice || choice.ends.length > 0 || choice.starts.length > 0;
		if (now && !differs && !("keep" in choice && home.history)) {
			issues.push("The roster already agrees with the record of title");
			add("");
			continue;
		}
		// Nobody looked at a home that was included with others at once, so it must
		// leave the present owners as they are.
		if (
			"bulk" in choice &&
			(now || differs || home.title.questions.length > 0)
		) {
			issues.push("This home needs a decision of its own. Review it");
			add("");
			continue;
		}
		const compare: Compare = judge(home.names);
		const answer = (name: string, other: string, same: boolean) => {
			const at = [nameKey(name), nameKey(other)].sort();
			if (!at[0] || at[0] === at[1]) return;
			answers.set(`${home.id} ${at.join(" | ")}`, {
				actorId: a.userId,
				officeId: a.officeId ?? null,
				propertyId: home.id,
				name,
				other,
				key: at.join(" | "),
				same,
			});
		};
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
		const valid = (link: Link, others: Link[], individual: boolean) => {
			try {
				validateLink(link, others, individual);
				return true;
			} catch (error) {
				if (!(error instanceof RegisterError)) throw error;
				issues.push(error.message);
				return false;
			}
		};
		const attempt = (
			next: Omit<Link, "createdAt" | "expectedEnd" | "remindedAt">,
			individual: boolean,
		) => {
			const link = {
				...next,
				expectedEnd: null,
				remindedAt: null,
				createdAt: new Date(),
			};
			if (!valid(link, after, individual)) return;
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
		for (const fix of choice.corrected ?? []) {
			const link = after.find((l) => l.id === fix.link);
			const owner = home.roster.find((r) => r.id === fix.link);
			if (!link || !owner) {
				issues.push("An owner on the roster changed. Review this home again");
				continue;
			}
			late(fix.on, fix.transfer);
			if (link.startsOn === fix.on) {
				issues.push(
					`${owner.name} already starts on ${displayDay(fix.on)}. Review this home again`,
				);
				continue;
			}
			if (
				after.some(
					(l) =>
						l.representsId === link.personId && (l.startsOn ?? "") < fix.on,
				)
			)
				issues.push(
					`${owner.name} has a representative from an earlier day. Correct that in Properties first`,
				);
			const others = after.filter((l) => l !== link);
			const next = { ...link, startsOn: fix.on };
			if (!valid(next, others, owner.kind === "individual")) continue;
			after = [...others, next];
			corrected.push({ home: home.id, on: fix.on, link });
			evidence.push({
				decisionId: decision.id,
				relationshipId: link.id,
				transferId: fix.transfer,
				change: "corrected",
			});
			words.push(
				`${owner.name} starts ${displayDay(fix.on)}, not ${displayDay(link.startsOn) || "on an unknown day"}`,
			);
		}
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
			if (!both.every((l) => inOrder({ ...l, endsOn: end.on }))) {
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
		// The person a name of a deed stands for: one on the roster or a new one.
		const who = (start: Named, mailing: string | null) => {
			const deed = start.as ?? start.name;
			if (start.match) {
				const known = byId.get(start.match);
				if (known) {
					if (!sameName(known.name, deed, compare))
						answer(known.name, deed, true);
					return known;
				}
				issues.push("A person on the roster changed. Review this home again");
				return;
			}
			const alike = roster.filter((p) => compare(p.name, start.name));
			const [same] = alike;
			if (same && !start.separate) {
				issues.push(
					`${same.name} is already on the roster. Say whether ${start.name} is the same person`,
				);
				return;
			}
			// Two people of one home whose names are alike.
			for (const p of alike)
				if (
					existing.some((l) => l.propertyId === home.id && l.personId === p.id)
				)
					answer(p.name, start.name, false);
			if (!sameName(start.name, deed, compare)) answer(start.name, deed, true);
			const at = `${start.kind} ${key(start.name)}`;
			const person = newPeople.get(at) ?? {
				id: randomUUID(),
				name: start.name,
				kind: start.kind,
				mailingAddress: null,
			};
			person.mailingAddress ??= mailing;
			newPeople.set(at, person);
			return person;
		};
		const owns = (person: { id: string; kind: string }, on: string) => ({
			...base(on),
			personId: person.id,
			representsId: null,
			role: "owner" as const,
			residence: "unknown" as const,
		});
		for (const former of choice.past ?? []) {
			late(former.on, former.transfer);
			late(former.until, former.left);
			// Where somebody lived while they owned a home says nothing about today.
			const person = who(former, null);
			const link =
				person &&
				attempt(
					{ ...owns(person, former.on), endsOn: former.until },
					person.kind === "individual",
				);
			if (!link) continue;
			pastLinks.push(link.id);
			evidence.push(
				{
					decisionId: decision.id,
					relationshipId: link.id,
					transferId: former.transfer,
					change: "starts",
				},
				{
					decisionId: decision.id,
					relationshipId: link.id,
					transferId: former.left,
					change: "ends",
				},
			);
			words.push(
				former.on === former.until
					? `${person.name} owned it for one day, ${displayDay(former.on)}`
					: `${person.name} owned it ${displayDay(former.on)} to ${displayDay(former.until)}`,
			);
		}
		for (const start of choice.starts) {
			late(start.on, start.transfer);
			const person = who(start, chain.get(start.transfer)?.mailing ?? null);
			if (!person) continue;
			const link = attempt(
				owns(person, start.on),
				person.kind === "individual",
			);
			if (!link) continue;
			incoming.push({ personId: person.id, kind: person.kind, on: start.on });
			evidence.push({
				decisionId: decision.id,
				relationshipId: link.id,
				transferId: start.transfer,
				change: "starts",
			});
			words.push(`${person.name} starts ${displayDay(start.on)}`);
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
		if (!now && !choice.past?.length && !choice.corrected?.length)
			issues.push("Nothing changes. Keep the roster and give a reason");
		if (
			now &&
			!after.some(
				(l) => l.role === "owner" && (!l.endsOn || l.endsOn > c.today),
			)
		)
			issues.push("The home would have no owner");
		decisions.push({
			...decision,
			action: now ? "applied" : "history",
			reason: null,
		});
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
	let before = 0;
	for (const { home, on, link } of corrected) {
		if (!link.personId) continue;
		const [{ n }] = await tx
			.select({ n: sql<number>`count(*)::int` })
			.from(invoices)
			.where(
				and(
					allowed,
					eq(invoices.propertyId, home),
					eq(invoices.payerId, link.personId),
					sql`${invoices.issueDate}<${on}`,
				),
			);
		before += n;
	}
	if (before)
		warnings.push(
			`${several(before, "invoice dated", "invoices dated")} before a corrected first day ${before === 1 ? "names" : "name"} that owner. ${before === 1 ? "It stays as it is." : "They stay as they are."} Correct ${before === 1 ? "it" : "them"} in Billing.`,
		);
	if (pastLinks.length) totals.counts.former = pastLinks.length;
	if (corrected.length) totals.counts.corrected = corrected.length;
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
				h.names.map((n) => [n.name, n.other, n.same]),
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
			if (pastLinks.length) created.past = pastLinks;
			if (corrected.length) created.started = [];
			for (const { on, link } of corrected) {
				const [done] = await tx
					.update(links)
					.set({ startsOn: on })
					.where(and(allowed, eq(links.id, link.id)))
					.returning({ id: links.id });
				check(done);
				created.started?.push({ id: link.id, on, from: link.startsOn });
			}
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
			for (const values of answers.values())
				await tx
					.insert(ownershipNames)
					.values({ ...values, runId })
					.onConflictDoUpdate({
						target: [ownershipNames.propertyId, ownershipNames.key],
						set: { same: values.same, actorId: a.userId },
						setWhere: allowed,
					});
		},
	};
}
