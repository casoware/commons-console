import { and, desc, eq, inArray, isNull, or, type SQL, sql } from "drizzle-orm";
import { user } from "#/db/schema";
import { type Actor, can, under } from "#/features/access/access.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { fingerprint } from "../billing/context.server";
import { nameKey } from "../ownership/names";
import { type Database, ensure } from "./access.server";
import { latestChoice, recordAnswer } from "./communication.server";
import { overlaps } from "./interval";
import { mergeChange, mergeNames, mergePair } from "./merge";
import { type Fold, type Kept, personMerges } from "./merge-schema";
import { keepPreferences } from "./preferences.server";
import { propertyRelationships as links, people, properties } from "./schema";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Row = Record<string, unknown>;
type Link = typeof links.$inferSelect;
type Party = typeof people.$inferSelect;
const name = sql.identifier;
const rowsOf = async <T extends Row>(tx: Tx, query: SQL) =>
	(await tx.execute<T>(query)).rows;

// Every column that names a person. The record is deleted in the end, so the
// database refuses a merge that forgets one. `right` is what shows the number
// to the reader, and `later` marks what an undo cannot split again.
type Column = {
	table: string;
	column?: string;
	key?: string;
	label: string;
	right: string;
	later?: true;
};
const money = "accounting.view";
const columns: Column[] = [
	{
		table: "property_relationship",
		label: "Relationships to homes",
		right: "properties.view",
		later: true,
	},
	{
		table: "property_relationship",
		column: "represents_id",
		label: "Representatives",
		right: "properties.view",
		later: true,
	},
	{
		table: "contact_correction",
		label: "Requested corrections",
		right: "properties.view",
	},
	{
		table: "contact_issue",
		label: "Returned messages",
		right: "properties.view",
	},
	{
		table: "correspondence",
		label: "Linked mail and calls",
		right: "correspondence.view",
	},
	{
		table: "notice_delivery",
		label: "Notices sent",
		right: "announcements.manage",
	},
	{
		table: "news_opt_out",
		label: "News opt-outs",
		right: "announcements.manage",
	},
	{ table: "matter_subject", label: "Matters", right: "matters.view" },
	{
		table: "invoice",
		column: "payer_id",
		label: "Invoices",
		right: money,
		later: true,
	},
	{
		table: "billing_receipt",
		column: "payer_id",
		label: "Payments",
		right: money,
		later: true,
	},
	{
		table: "billing_cycle_item",
		label: "Statements and reminders",
		right: money,
	},
	{
		table: "journal_line",
		column: "payer_id",
		label: "Ledger lines",
		right: money,
		later: true,
	},
	{
		table: "payment_attempt",
		column: "payer_id",
		label: "Card and bank payments",
		right: money,
		later: true,
	},
	{
		table: "payment_mandate",
		column: "payer_id",
		label: "Automatic payments",
		right: money,
		later: true,
	},
	{
		table: "closing_check",
		column: "payer_id",
		key: "submission_id",
		label: "Closing statements",
		right: money,
		later: true,
	},
	{ table: "archive_record", label: "Imported old records", right: money },
	{
		table: "voting_authority",
		label: "Entries in voter registers",
		right: "voting.observe",
		later: true,
	},
	{
		table: "person_merge",
		column: "survivor_id",
		label: "Earlier merges",
		right: "properties.view",
	},
];
const keyOf = (c: Column) => `${c.table}.${c.column ?? "person_id"}`;
// What belongs to one relationship, for two that become one.
const dependents = [
	"home_invitation",
	"property_record",
	"meeting_attendance",
	"payment_attempt",
	"payment_mandate",
	"voting_authority",
];
const noun = {
	owner: "Owner",
	representative: "Representative",
	tenant: "Tenant",
	occupant: "Occupant",
	vacancy: "Vacancy",
};
export const mayMerge = (a: Actor) =>
	sql<boolean>`(${can(a, "properties.view")} and (${can(a, "properties.correct")} or ${can(a, "access.manage")}))`;
const json = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`;
const ids = (list: string[]) =>
	sql`(select value::uuid from jsonb_array_elements_text(${json(list)}))`;

const earliest = (a: string | null, b: string | null) =>
	a && b ? (a < b ? a : b) : (a ?? b);
const latest = (a: string | null, b: string | null) =>
	a && b ? (a > b ? a : b) : null;
type Pair = { into: Link; duplicate: Link; after: Link };
// The same relationship to the same home, recorded for both. It becomes one
// that covers the time of both.
function foldable(rows: Link[], from: string, to: string) {
	const as = (id: string | null) => (id === from ? to : id);
	const moves = (row: Link) =>
		row.personId === from || row.representsId === from;
	const stays = new Map(
		rows.filter((row) => !moves(row)).map((row) => [row.id, row]),
	);
	const same = (row: Link, other: Link) =>
		row.propertyId === other.propertyId &&
		row.role === other.role &&
		as(row.personId) === as(other.personId) &&
		as(row.representsId) === as(other.representsId) &&
		overlaps(row, other);
	const pairs: Pair[] = [];
	const problems: string[] = [];
	for (const duplicate of rows.filter(moves)) {
		const found = [...stays.values()].filter((row) => same(row, duplicate));
		if (!found.length) continue;
		const [into] = found;
		const after = {
			...into,
			startsOn: earliest(into.startsOn, duplicate.startsOn),
			endsOn: latest(into.endsOn, duplicate.endsOn),
			expectedEnd: into.expectedEnd ?? duplicate.expectedEnd,
			residence:
				into.residence === "unknown" ? duplicate.residence : into.residence,
		};
		if (after.endsOn) after.expectedEnd = null;
		stays.set(into.id, after);
		pairs.push({ into, duplicate, after });
		if (
			found.length > 1 ||
			[...stays.values()].some((row) => row.id !== into.id && same(row, after))
		)
			problems.push(duplicate.propertyId);
	}
	return { pairs, problems };
}

async function counts(tx: Tx, personId: string) {
	const [row] = await rowsOf<Record<string, number>>(
		tx,
		sql`select ${sql.join(
			columns.map(
				(c) =>
					sql`(select count(*)::int from ${name(c.table)} where ${name(c.column ?? "person_id")}=${personId}) as ${name(keyOf(c))}`,
			),
			sql`,`,
		)}`,
	);
	return row;
}
const withRep = (row: Link, people: Map<string, string>) =>
	row.representsId ? ` for ${people.get(row.representsId) ?? "an owner"}` : "";

// Everything the two records hold, what would move and what stops it. Writes
// nothing. The digest covers what the reader saw and what they may not see.
async function plan(tx: Tx, a: Actor, pair: { from: string; to: string }) {
	const { from, to } = pair;
	const both = await tx
		.select()
		.from(people)
		.where(and(mayMerge(a), inArray(people.id, [from, to])));
	const merged = both.find((row) => row.id === from);
	const survivor = both.find((row) => row.id === to);
	ensure(merged && survivor);
	const rows = await tx
		.select()
		.from(links)
		.where(
			or(
				inArray(links.personId, [from, to]),
				inArray(links.representsId, [from, to]),
			),
		)
		.orderBy(links.id);
	const { pairs, problems } = foldable(rows, from, to);
	const homes = new Map(
		(rows.length
			? await tx
					.select({ id: properties.id, street: properties.streetAddress })
					.from(properties)
					.where(
						inArray(
							properties.id,
							rows.map((row) => row.propertyId),
						),
					)
			: []
		).map((row) => [row.id, row.street]),
	);
	const moving = await counts(tx, from);
	const [rights] = await rowsOf<Record<string, boolean>>(
		tx,
		sql`select ${sql.join(
			[...new Set(columns.map((c) => c.right))].map(
				(right) => sql`${can(a, right)} as ${name(right)}`,
			),
			sql`,`,
		)}`,
	);
	const two = sql`(${from}::uuid,${to}::uuid)`;
	const side = (column: SQL) => sql`(${column}=${from}::uuid)`;
	const [found] = await rowsOf<{
		accounts: boolean;
		signed: boolean;
		other: boolean;
		corrections: boolean;
		sending: boolean;
		checks: boolean;
		votes: string[] | null;
		transfers: boolean;
	}>(
		tx,
		sql`with account as (select distinct ${side(sql`r.person_id`)} as gone, i.user_id
 from home_invitation i join property_relationship r on r.id=i.relationship_id
 where r.person_id in ${two} and i.revoked_at is null),
 act as (select ${side(sql`v.person_id`)} as gone, s.id as seat, s.contest_id, c.choices
 from voting_authority v join voting_seat s on s.id=v.seat_id
 join vote_participation p on p.authority_id=v.id and p.voided_at is null
 left join recorded_vote c on c.participation_id=p.id where v.person_id in ${two}
 union all select ${side(sql`v.person_id`)}, s.id, s.contest_id, null
 from voting_authority v join voting_seat s on s.id=v.seat_id
 join vote_proxy p on p.grantor_id=v.id and p.revoked_at is null where v.person_id in ${two})
 select
 exists(select 1 from account x join account y on x.gone and not y.gone and x.user_id<>y.user_id) as accounts,
 exists(select 1 from account where gone) as signed,
 exists(select 1 from account where not gone) as other,
 exists(select 1 from contact_correction c where c.person_id in ${two} and c.reviewed_at is null) as corrections,
 exists(select 1 from notice_delivery d where d.person_id in ${two} and d.status in ('queued','sending')) as sending,
 exists(select 1 from billing_receipt x join billing_receipt y on x.reference=y.reference and x.received_on=y.received_on
 where x.payer_id=${from} and y.payer_id=${to} and x.kind='check' and y.kind='check' and x.reversal_id is null and y.reversal_id is null) as checks,
 (select array_agg(distinct q.question->>'title') from act x join act y on x.gone and not y.gone and x.contest_id=y.contest_id
 and (x.seat=y.seat or x.choices<>y.choices) join vote_contest q on q.id=x.contest_id) as votes,
 exists(select 1 from jsonb_to_recordset(${json(pairs.map((p) => ({ x: p.duplicate.id, y: p.into.id })))}) as f(x uuid,y uuid)
 join title_participant p on p.relationship_id=f.x join title_participant q on q.relationship_id=f.y and q.role=p.role and q.transfer_id<>p.transfer_id) as transfers`,
	);
	const refusals: string[] = [];
	const refuse = (when: unknown, text: string) => when && refusals.push(text);
	refuse(
		found.accounts,
		"Each record has its own account. Two accounts cannot become one, so end the access of one of them first.",
	);
	refuse(
		rows.some(
			(row) =>
				row.personId !== row.representsId &&
				[from, to].includes(row.personId ?? "") &&
				[from, to].includes(row.representsId ?? ""),
		),
		"One of them represents the other, so the register says they are two people.",
	);
	refuse(
		found.votes,
		rights["voting.observe"]
			? `Both records took part in the same vote in a way that one person cannot: ${found.votes?.join(", ")}.`
			: "The voting records keep these two apart. Ask somebody who can see the votes.",
	);
	refuse(
		found.corrections,
		"A requested contact correction is waiting. Review it first.",
	);
	refuse(
		found.sending,
		"A notice to one of them is being sent. Try again when it has left.",
	);
	refuse(
		found.checks,
		"Both records have a check with the same number and day. Reverse the one that was entered twice first.",
	);
	refuse(
		found.transfers,
		"Two different transfers of one home name these records in the same role. Correct the transfers first.",
	);
	for (const id of new Set(problems))
		refuse(
			true,
			`The dates at ${homes.get(id)} overlap in more than one relationship. Correct them first.`,
		);
	refuse(
		survivor.kind !== "individual" &&
			rows.some(
				(row) =>
					row.personId === from &&
					(row.residence === "resident" ||
						row.role === "occupant" ||
						row.role === "representative"),
			),
		"The record that stays is an organization, and the other one lives in a home or represents somebody. Keep the other record instead.",
	);
	const contact = [
		["Email", "email"],
		["Phone", "phone"],
		["Mailing address", "mailingAddress"],
	] as const;
	const fills = contact.flatMap(([label, key]) =>
		!survivor[key] && merged[key] ? [{ label, key, value: merged[key] }] : [],
	);
	const differs = [
		...(survivor.name === merged.name
			? []
			: [{ label: "Name", stays: survivor.name, goes: merged.name }]),
		...(survivor.kind === merged.kind
			? []
			: [{ label: "Kind", stays: survivor.kind, goes: merged.kind }]),
		...contact.flatMap(([label, key]) =>
			survivor[key] && merged[key] && survivor[key] !== merged[key]
				? [{ label, stays: survivor[key], goes: merged[key] }]
				: [],
		),
	];
	const names = new Map(both.map((row) => [row.id, row.name]));
	const shown = new Map<string, number>();
	let hidden = false;
	for (const c of columns) {
		if (!rights[c.right]) hidden = true;
		else if (moving[keyOf(c)])
			shown.set(c.label, (shown.get(c.label) ?? 0) + moving[keyOf(c)]);
	}
	return {
		merged,
		survivor,
		rows,
		pairs,
		fills,
		view: {
			merged: { id: from, name: merged.name },
			survivor: { id: to, name: survivor.name },
			moves: [...shown].map(([label, count]) => ({ label, count })),
			// Areas the reader cannot open move as well, without a number here.
			hidden,
			homes: rows
				.filter((row) => row.personId === from)
				.map((row) => ({
					id: row.id,
					text: `${noun[row.role]}${withRep(row, names)}, ${homes.get(row.propertyId)}`,
					folded: pairs.some((p) => p.duplicate.id === row.id),
				})),
			fills: fills.map(({ label, value }) => ({ label, value })),
			differs,
			account:
				found.signed && !found.other
					? ("moves" as const)
					: found.other && !found.signed
						? ("gains" as const)
						: null,
			refusals,
			digest: fingerprint({
				both: [merged, survivor].map((row) => [row.id, row.revision, row.name]),
				rows,
				moving,
				staying: await counts(tx, to),
				refusals,
			}),
		},
	};
}

export async function previewMerge(db: Database, a: Actor, raw: unknown) {
	const { survivorId, mergedId } = mergePair.parse(raw);
	return db.transaction(
		async (tx) => (await plan(tx, a, { from: mergedId, to: survivorId })).view,
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}

// The merges whose result is this person, newest first.
export async function listMerges(db: Database, a: Actor, personId: string) {
	return db
		.select({
			id: personMerges.id,
			name: personMerges.name,
			reason: personMerges.reason,
			at: personMerges.createdAt,
			by: user.name,
			undoneAt: personMerges.undoneAt,
			undoReason: personMerges.undoReason,
		})
		.from(personMerges)
		.innerJoin(user, eq(user.id, personMerges.actorId))
		.where(and(mayMerge(a), eq(personMerges.survivorId, personId)))
		.orderBy(desc(personMerges.position));
}

// Two names that one home knows, as the two records that carry them.
export async function findPair(db: Database, a: Actor, raw: unknown) {
	const { propertyId, names } = mergeNames.parse(raw);
	const rows = await db
		.select({ id: people.id, name: people.name })
		.from(people)
		.where(
			and(
				mayMerge(a),
				or(
					sql`${people.id} in (select r.person_id from property_relationship r where r.property_id=${propertyId})`,
					sql`lower(${people.name}) in (lower(${names[0]}),lower(${names[1]}))`,
				),
			),
		)
		.orderBy(people.name, people.id);
	// The very spelling first, then the same words in another order.
	const [one, two] = names.map((text) => {
		const exact = rows.filter(
			(row) => row.name.toLowerCase() === text.toLowerCase(),
		);
		return exact.length
			? exact
			: rows.filter((row) => nameKey(row.name) === nameKey(text));
	});
	if (one.length !== 1 || two.length !== 1 || one[0].id === two[0].id)
		return null;
	return { one: one[0], two: two[0] };
}

const point = async (
	tx: Tx,
	c: Pick<Column, "table" | "column" | "key">,
	from: string,
	to: string,
	only?: string[],
) => {
	const column = name(c.column ?? "person_id");
	const key = name(c.key ?? "id");
	return (
		await rowsOf<{ id: string }>(
			tx,
			sql`update ${name(c.table)} set ${column}=${to}::uuid where ${column}=${from}::uuid${only ? sql` and ${key} in ${ids(only)}` : sql``} returning ${key}::text as id`,
		)
	).map((row) => row.id);
};
const rowJson = async (tx: Tx, table: string, where: SQL) =>
	(
		await rowsOf<{ row: Row }>(
			tx,
			sql`select to_jsonb(t) as row from ${name(table)} t where ${where}`,
		)
	).map(({ row }) => row);
const putBack = (tx: Tx, table: string, rows: Row[]) =>
	rows.length
		? tx.execute(
				sql`insert into ${name(table)} select * from jsonb_populate_recordset(null::${name(table)},${json(rows)})`,
			)
		: null;

const linked = (tx: Tx, table: string, id: string) =>
	rowJson(tx, table, sql`t.relationship_id=${id} order by to_jsonb(t)::text`);

async function fold(tx: Tx, { into, duplicate, after }: Pair): Promise<Fold> {
	const [gone] = await rowJson(
		tx,
		"property_relationship",
		sql`t.id=${duplicate.id}`,
	);
	const [before] = await rowJson(
		tx,
		"property_relationship",
		sql`t.id=${into.id}`,
	);
	const moved: Fold["moved"] = {};
	const dropped: Fold["dropped"] = {};
	const joined: Fold["joined"] = {};
	for (const table of dependents)
		moved[table] = (
			await rowsOf<{ id: string }>(
				tx,
				sql`update ${name(table)} set relationship_id=${into.id} where relationship_id=${duplicate.id} returning id::text as id`,
			)
		).map((row) => row.id);
	// These say once that a relationship took part in a transfer, or that it
	// receives the bills. The links of both are kept and put back by an undo.
	for (const table of [
		"title_participant",
		"title_decision_link",
		"delivery_contact",
	]) {
		dropped[table] = await rowJson(
			tx,
			table,
			sql`t.relationship_id in (${duplicate.id},${into.id})`,
		);
		await tx.execute(
			sql`delete from ${name(table)} where relationship_id in (${duplicate.id},${into.id})`,
		);
		const seen = new Map<string, Row>();
		for (const row of dropped[table]) {
			const next = { ...row, relationship_id: into.id };
			const key = JSON.stringify(
				table === "title_participant"
					? row.role
					: table === "title_decision_link"
						? [row.decision_id, row.change]
						: null,
			);
			const other = seen.get(key);
			seen.set(key, {
				...(other ?? next),
				...(table === "delivery_contact" && (other ?? next)
					? {
							primary_recipient:
								!!other?.primary_recipient || !!row.primary_recipient,
						}
					: {}),
			});
		}
		await putBack(tx, table, [...seen.values()]);
		joined[table] = await linked(tx, table, into.id);
	}
	await tx.delete(links).where(eq(links.id, duplicate.id));
	const { startsOn, endsOn, expectedEnd, residence } = after;
	await tx
		.update(links)
		.set({ startsOn, endsOn, expectedEnd, residence })
		.where(eq(links.id, into.id));
	const [result] = await rowJson(
		tx,
		"property_relationship",
		sql`t.id=${into.id}`,
	);
	return {
		into: into.id,
		duplicate: gone,
		before,
		after: result,
		moved,
		dropped,
		joined,
	};
}

const fillOf = (row: Pick<Party, "email" | "phone" | "mailingAddress">) => ({
	email: row.email,
	phone: row.phone,
	mailingAddress: row.mailingAddress,
});
const snake = (row: Row) =>
	({
		email: row.email,
		phone: row.phone,
		mailingAddress: row.mailing_address,
	}) as Pick<Party, "email" | "phone" | "mailingAddress">;

export async function changeMerge(db: Database, a: Actor, raw: unknown) {
	const change = mergeChange.parse(raw);
	a = under(a, ["properties.correct", "access.manage"]);
	return db.transaction(async (tx) => {
		const audit = (action: string, id: string, other: string) =>
			appendAuditEvent(tx, {
				action,
				actor: createAuditActor("user", a.userId),
				subject: createAuditSubject("person", id),
				metadata: { other, officeId: a.officeId ?? null },
			});
		if (change.action === "undo") return undo(tx, a, change, audit);
		const { survivorId: to, mergedId: from } = change;
		// A row that is being written with either person holds this up, and what
		// comes later finds the record gone instead of being lost with it.
		await tx
			.select({ id: people.id })
			.from(people)
			.where(and(mayMerge(a), inArray(people.id, [from, to])))
			.orderBy(people.id)
			.for("update");
		const { merged, survivor, pairs, fills, view } = await plan(tx, a, {
			from,
			to,
		});
		ensure(!view.refusals.length, view.refusals.join(" "));
		ensure(
			view.digest === change.digest,
			"Something changed since you looked. Review the merge again.",
		);
		const [saved] = await rowsOf<{ id: string }>(
			tx,
			sql`insert into ${personMerges} (survivor_id,merged_id,name,reason,moved,actor_id,office_id)
 select ${to},${from},${merged.name},${change.reason},'{}'::jsonb,${a.userId},${a.officeId ?? null}::uuid where ${mayMerge(a)} returning id`,
		);
		ensure(saved);
		const [person] = await rowJson(tx, "person", sql`t.id=${from}`);
		const [before] = await rowJson(tx, "person", sql`t.id=${to}`);
		const choices = await rowJson(
			tx,
			"contact_choice",
			sql`t.person_id=${from} order by t.id`,
		);
		await tx.execute(sql`delete from contact_choice where person_id=${from}`);
		const folds: Fold[] = [];
		for (const pair of pairs) folds.push(await fold(tx, pair));
		// Both may be linked to one matter or one thread. One link is enough.
		const twice = async (query: SQL) =>
			(await rowsOf<{ id: string }>(tx, query)).map((row) => row.id);
		const hidden = {
			matter_subject:
				await twice(sql`update matter_subject x set removed_at=now(),removed_by=${a.userId}
 where x.person_id=${from} and x.removed_at is null and exists(select 1 from matter_subject y where y.person_id=${to} and y.matter_id=x.matter_id and y.removed_at is null) returning x.id::text as id`),
			correspondence:
				await twice(sql`update correspondence x set withdrawn_at=now(),withdrawn_by=${a.userId},reason='Two records of one person were merged'
 where x.person_id=${from} and x.withdrawn_at is null and x.thread_id is not null and exists(select 1 from correspondence y where y.person_id=${to} and y.thread_id=x.thread_id and y.withdrawn_at is null) returning x.id::text as id`),
		};
		const doubled =
			await twice(sql`update notice_delivery x set former_person_id=${from}
 where x.person_id=${from} and x.former_person_id is null and exists(select 1 from notice_delivery y where y.person_id=${to} and y.notice_id=x.notice_id and y.property_id is not distinct from x.property_id and y.former_person_id is null) returning x.id::text as id`);
		const moved: Record<string, string[]> = {};
		for (const c of columns) moved[keyOf(c)] = await point(tx, c, from, to);
		let { revision } = survivor;
		if (fills.length) {
			revision += 1;
			await tx
				.update(people)
				.set({
					...Object.fromEntries(fills.map(({ key, value }) => [key, value])),
					revision,
				})
				.where(eq(people.id, to));
			await keepPreferences(tx, to, a.userId);
		}
		// Every reference is gone by now, or the database refuses this.
		await tx.delete(people).where(eq(people.id, from));
		// One of the two said no to electronic communication, and nobody is opted
		// in by a merge.
		const refused =
			choices.at(-1)?.electronic === false &&
			(await latestChoice(tx, to))?.electronic !== false;
		const refusal = refused
			? await recordAnswer(
					tx,
					{ id: to, revision, email: null },
					false,
					a.userId,
				)
			: undefined;
		const kept: Kept = {
			person,
			survivor: { before, revision },
			choices,
			refusal,
			folds,
			hidden,
			doubled,
			totals: await counts(tx, to),
		};
		await tx
			.update(personMerges)
			.set({ moved, kept })
			.where(eq(personMerges.id, saved.id));
		await audit("person.merge", to, from);
		return { id: saved.id, personId: to };
	});
}

async function undo(
	tx: Tx,
	a: Actor,
	change: { id: string; reason: string },
	audit: (action: string, id: string, other: string) => Promise<unknown>,
) {
	const [target] = await tx
		.select({ to: personMerges.survivorId })
		.from(personMerges)
		.where(and(mayMerge(a), eq(personMerges.id, change.id)));
	ensure(target);
	await tx
		.select({ id: people.id })
		.from(people)
		.where(eq(people.id, target.to))
		.for("update");
	const [merge] = await tx
		.update(personMerges)
		.set({
			undoneAt: sql`now()`,
			undoneBy: a.userId,
			undoneOffice: a.officeId ?? null,
			undoReason: change.reason,
		})
		.where(
			and(
				mayMerge(a),
				eq(personMerges.id, change.id),
				eq(personMerges.survivorId, target.to),
				isNull(personMerges.undoneAt),
			),
		)
		.returning();
	ensure(merge?.kept, "This merge was undone already.");
	const { kept, moved, mergedId: from, survivorId: to } = merge;
	const [later] = await tx
		.select({ name: personMerges.name })
		.from(personMerges)
		.where(
			and(
				eq(personMerges.survivorId, to),
				isNull(personMerges.undoneAt),
				sql`${personMerges.position}>${merge.position}`,
			),
		)
		.orderBy(desc(personMerges.position))
		.limit(1);
	ensure(!later, `Undo the later merge with ${later?.name} first.`);
	const [now] = await tx.select().from(people).where(eq(people.id, to));
	ensure(
		now.revision === kept.survivor.revision,
		"The contact details were changed since the merge, so it stays. Correct the two records by hand.",
	);
	const totals = await counts(tx, to);
	const grown = columns.find(
		(c) => c.later && totals[keyOf(c)] !== kept.totals[keyOf(c)],
	);
	ensure(
		!grown,
		`This merge can no longer be undone: something was recorded for ${now.name} since (${grown?.label.toLowerCase()}), and nothing says which of the two it belongs to.`,
	);
	for (const f of kept.folds) {
		const [row] = await rowJson(
			tx,
			"property_relationship",
			sql`t.id=${f.into}`,
		);
		const links: Row = {};
		for (const table of Object.keys(f.joined))
			links[table] = await linked(tx, table, f.into);
		ensure(
			row &&
				fingerprint(row) === fingerprint(f.after) &&
				fingerprint(links) === fingerprint(f.joined),
			"A relationship that the merge joined was changed since, so the merge stays. Correct the records by hand.",
		);
	}
	await putBack(tx, "person", [kept.person]);
	for (const c of columns) {
		const list = moved[keyOf(c)];
		if (list.length)
			ensure(
				(await point(tx, c, to, from, list)).length === list.length,
				`This merge can no longer be undone: ${c.label.toLowerCase()} were changed since.`,
			);
	}
	for (const f of [...kept.folds].reverse()) {
		const { starts_on, ends_on, expected_end, residence } = f.before;
		await tx.execute(
			sql`update property_relationship set starts_on=${starts_on}::date,ends_on=${ends_on}::date,expected_end=${expected_end}::date,residence=${residence} where id=${f.into}`,
		);
		await putBack(tx, "property_relationship", [f.duplicate]);
		for (const [table, list] of Object.entries(f.moved))
			if (list.length)
				await tx.execute(
					sql`update ${name(table)} set relationship_id=${String(f.duplicate.id)}::uuid where id in ${ids(list)}`,
				);
		for (const [table, rows] of Object.entries(f.dropped)) {
			await tx.execute(
				sql`delete from ${name(table)} where relationship_id=${f.into}`,
			);
			await putBack(tx, table, rows);
		}
	}
	await tx.execute(
		sql`update notice_delivery set former_person_id=null where id in ${ids(kept.doubled)}`,
	);
	await tx.execute(
		sql`update matter_subject set removed_at=null,removed_by=null where id in ${ids(kept.hidden.matter_subject)}`,
	);
	await tx.execute(
		sql`update correspondence set withdrawn_at=null,withdrawn_by=null,reason=null where id in ${ids(kept.hidden.correspondence)}`,
	);
	if (kept.refusal)
		await tx.execute(
			sql`delete from contact_choice where id=${kept.refusal} and person_id=${to}`,
		);
	await putBack(tx, "contact_choice", kept.choices);
	const before = snake(kept.survivor.before);
	if (fingerprint(fillOf(now)) !== fingerprint(before)) {
		await tx
			.update(people)
			.set({ ...before, revision: now.revision + 1 })
			.where(eq(people.id, to));
		await keepPreferences(tx, to, a.userId);
	}
	await audit("person.merge.undo", to, from);
	return { id: merge.id, personId: to };
}
