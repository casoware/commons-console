import {
	and,
	eq,
	inArray,
	isNull,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import {
	documentVersions as files,
	invoices,
	journalEntries,
	matters,
	meetingResolutions,
	meetings,
	offices,
	payables,
	people,
	properties,
	submissions,
	mailThreads as threads,
	user,
	vendors,
} from "#/db/schema";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { PublicError } from "#/lib/public-error";
import { type Actor, can, under } from "../access/access-sql.server";
import type { EvidenceRecord } from "../documents/evidence.server";
import { attachable, visibleVersion } from "../documents/publications.server";
import { reviewer, submissionTitle } from "../forms/visibility.server";
import { type Database, right, sendRight } from "../mail/rights.server";
import { readable as matterReadable } from "../matters/access.server";
import { readable } from "../meetings/meetings.server";
import { today } from "../properties/access.server";
import {
	finder,
	namedHomes,
	shortAddress,
	sortHomes,
} from "../properties/address";
import { referenceOf } from "../references/references.server";
import { rights } from "../vendors/rights.server";
import {
	type Anchor,
	type Command,
	type Query,
	type Target,
	types,
} from "./input";
import { correspondence as c } from "./schema";

type Kind = Target["kind"];
function records(a: Actor, k: Anchor["kind"]) {
	const financial = can(a, "accounting.view");
	switch (k) {
		case "property":
			return {
				table: properties,
				id: properties.id,
				name: properties.streetAddress,
				permission: can(a, "properties.view", { propertyId: properties.id }),
			};
		case "person":
			return {
				table: people,
				id: people.id,
				name: people.name,
				permission: sql`(${can(a, "properties.view")} or exists(select 1 from property_relationship h where h.person_id=${people.id} and h.starts_on<=${today} and (h.ends_on is null or h.ends_on>${today}) and ${can(a, "properties.view", { propertyId: sql`h.property_id` })}))`,
			};
		case "submission":
			return {
				table: submissions,
				id: submissions.id,
				name: submissionTitle,
				permission: reviewer(a),
			};
		case "vendor":
			return {
				table: vendors,
				id: vendors.id,
				name: vendors.displayName,
				permission: rights(a).view,
			};
		case "payable":
			return {
				table: payables,
				id: payables.id,
				name: sql`concat_ws(' · ',${payables.payee},${payables.invoiceNumber})`,
				permission: rights(a).bills,
			};
		case "invoice":
			return {
				table: invoices,
				id: invoices.id,
				name: sql`concat(${invoices.snapshot}#>>'{policy,prefix}',lpad(${invoices.number}::text,greatest(5,length(${invoices.number}::text)),'0'))`,
				permission: financial,
			};
		case "entry":
			return {
				table: journalEntries,
				id: journalEntries.id,
				name: journalEntries.reference,
				permission: financial,
			};
		case "resolution":
			return {
				table: meetingResolutions,
				id: meetingResolutions.id,
				name: meetingResolutions.title,
				permission: sql`exists(select 1 from ${meetings} where ${meetings.id}=${meetingResolutions.meetingId} and ${meetings.kind}='board' and ${meetings.minutesApprovedAt} is not null and ${meetings.cancelledAt} is null and (${can(a, "meetings.manage")} or ${can(a, "meetings.approve")} or ${readable(a)}))`,
			};
		case "matter":
			return {
				table: matters,
				id: matters.id,
				name: matters.title,
				permission: matterReadable(a, matters.id),
			};
		case "thread":
			return {
				table: threads,
				id: threads.id,
				name: threads.subject,
				permission: right(a, "view", threads.mailboxId),
			};
	}
}
export function allowed(
	a: Actor,
	kind: Anchor["kind"],
	id: string | SQLWrapper,
) {
	const r = records(a, kind);
	return sql<boolean>`exists(select 1 from ${r.table} where ${r.id}=${id} and ${r.permission})`;
}
// The interactions that refer to a file, and the right to see one of them.
export function contactEvidence(a: Actor): EvidenceRecord {
	return {
		file: c.evidence,
		from: sql`${c}`,
		current: isNull(c.withdrawnAt),
		see: sql`(${can(a, "correspondence.view")} and (${sql.join(
			(Object.keys(types) as Kind[]).map((k) => {
				const r = records(a, k);
				return sql`${c[k]} in (select ${r.id} from ${r.table} where ${r.permission})`;
			}),
			sql` or `,
		)}))`,
	};
}
function permitted(a: Actor, source: Anchor) {
	return allowed(a, source.kind, source.id);
}
function editThread(a: Actor, id: string | SQLWrapper) {
	return sql<boolean>`exists(select 1 from ${threads} where ${threads.id}=${id} and ${sendRight(a, threads.mailboxId, true)})`;
}
function manage(a: Actor) {
	return sql<boolean>`(${can(a, "correspondence.manage")} and ${can(a, "correspondence.view")})`;
}
/** Whether the person links records to conversations at all. */
export const mayLink = manage;
/** Links a conversation to a submission that the same transaction makes. */
export async function linkThread(
	tx: Pick<Database, "select" | "insert">,
	a: Actor,
	thread: string,
	submission: string,
) {
	a = under(a, "correspondence.manage");
	const [allowed] = await tx
		.select({ id: threads.id })
		.from(threads)
		.where(and(manage(a), eq(threads.id, thread), editThread(a, thread)));
	if (!allowed) throw new PublicError("That conversation is unavailable.");
	const [{ id }] = await tx
		.insert(c)
		.values({
			channel: "email",
			thread,
			submission,
			actorId: a.userId,
			officeId: a.officeId,
		})
		.returning({ id: c.id });
	await appendAuditEvent(tx, {
		actor: createAuditActor("user", a.userId),
		subject: createAuditSubject("correspondence", id),
		action: "correspondence.link",
		metadata: { officeId: a.officeId ?? null },
	});
}
/** Ends such a link again. */
export async function unlinkThread(
	tx: Pick<Database, "insert" | "update">,
	a: Actor,
	id: string,
	submission: string,
	reason: string,
) {
	a = under(a, "correspondence.manage");
	const [ended] = await tx
		.update(c)
		.set({ withdrawnBy: a.userId, withdrawnAt: new Date(), reason })
		.where(
			and(
				manage(a),
				editThread(a, c.thread),
				eq(c.id, id),
				eq(c.submission, submission),
				isNull(c.withdrawnAt),
			),
		)
		.returning({ id: c.id });
	if (!ended) throw new PublicError("That conversation is unavailable.");
	await appendAuditEvent(tx, {
		actor: createAuditActor("user", a.userId),
		subject: createAuditSubject("correspondence", id),
		action: "correspondence.withdraw",
		metadata: { officeId: a.officeId ?? null },
	});
}
/** The conversations linked to these submissions that this person may open. */
export const linkedThreads = (
	db: Pick<Database, "select">,
	a: Actor,
	ids: string[],
) =>
	db
		.select({
			submission: c.submission,
			link: c.id,
			id: threads.id,
			subject: threads.subject,
			editable: sql<boolean>`(${manage(a)} and ${editThread(a, c.thread)})`,
		})
		.from(c)
		.innerJoin(threads, eq(threads.id, c.thread))
		.where(
			and(
				inArray(c.submission, ids),
				isNull(c.withdrawnAt),
				can(a, "correspondence.view"),
				right(a, "view", threads.mailboxId),
			),
		)
		.orderBy(c.createdAt);
const actor = sql`coalesce(${offices.title}||' · ','')||${user.name}`;
type Row = {
	id: string;
	target: string;
	label: string;
	name: string;
	day: string;
	editable: boolean;
};
async function threadRows(
	db: Database,
	a: Actor,
	anchor: Anchor,
	k: Kind,
	scope: SQL,
) {
	const reverse = anchor.kind === "thread";
	const type = reverse ? k : "thread";
	const r = records(a, type);
	const rows =
		await db.execute<Row>(sql`select ${c.id} as id,${r.id} as target,${r.name} as label,${actor} as name,${c.createdAt}::text as day,
 (${manage(a)} and ${editThread(a, c.thread)}) as editable
 from ${c} join ${r.table} on ${r.id}=${reverse ? c[k] : c.thread}
 join ${user} on ${user.id}=${c.actorId} left join ${offices} on ${offices.id}=${c.officeId}
 where ${scope} and ${r.permission} and ${c[anchor.kind]}=${anchor.id} and ${c.withdrawnAt} is null and ${c.channel}='email' order by ${c.createdAt} desc`);
	return rows.rows.map((row) => ({
		...row,
		label: type === "property" ? shortAddress(row.label) : row.label,
		kind: type as Anchor["kind"],
		record: reverse ? { kind: k, id: row.target } : (anchor as Target),
		thread: reverse ? anchor.id : row.target,
	}));
}
export async function choices(
	db: Pick<Database, "execute">,
	a: Actor,
	k: Anchor["kind"],
	scope: SQL,
	search: string,
) {
	const r = records(a, k);
	const condition =
		k === "thread" ? sendRight(a, threads.mailboxId, true) : r.permission;
	if (k === "property" || k === "person") {
		// Spelling and sorting of names and addresses are not SQL's to judge. The
		// statement still returns only the records this actor may open.
		const { rows } = await db.execute<{
			id: string;
			street: string;
			lot: string;
			reference: string;
		}>(sql`
 select ${r.id} as id,${referenceOf(r.id)} as reference,${r.name} as street,${k === "property" ? properties.lotId : sql`''`} as lot from ${r.table}
 where ${scope} and ${condition}`);
		const found = finder(search);
		const named =
			k === "property"
				? namedHomes(rows, { lots: true })
				: sortHomes(
						rows.map((row) => ({ id: row.id, name: row.street })),
						(row) => row.name,
					);
		const references = new Map(rows.map((row) => [row.id, row.reference]));
		return named
			.filter((row) => found(row.name, references.get(row.id) ?? ""))
			.slice(0, 60)
			.map((row) => ({ id: row.id, label: row.name }));
	}
	return (
		await db.execute<{ id: string; label: string }>(sql`
 select ${r.id} as id,${r.name} as label from ${r.table}
 where ${scope} and ${condition} and position(lower(${search}) in lower(concat_ws(' ',${r.name},${referenceOf(r.id)})))>0
 order by 2,1 limit 60`)
	).rows;
}

export async function panel(
	db: Database,
	a: Actor,
	{ anchor, category, search }: Query,
) {
	const view = permitted(a, anchor);
	const scope = sql<boolean>`(${view} and ${can(a, "correspondence.view")})`;
	const edit = sql<boolean>`(${scope} and ${manage(a)} and ${anchor.kind === "thread" ? editThread(a, anchor.id) : sql`true`})`;
	const [access] = await db
		.select({ edit })
		.from(sql`(values (1)) as authority`)
		.where(scope);
	if (!access) throw new PublicError("Check access and refresh.");
	const linked =
		anchor.kind === "thread"
			? (
					await Promise.all(
						(Object.keys(types) as Kind[]).map((k) =>
							threadRows(db, a, anchor, k, scope),
						),
					)
				).flat()
			: await threadRows(db, a, anchor, anchor.kind, scope);
	const contacts =
		anchor.kind === "thread"
			? []
			: await db
					.select({
						id: c.id,
						channel: c.channel,
						occurred: c.occurred,
						direction: c.direction,
						summary: c.summary,
						contact: c.contact,
						actor: sql<string>`${actor}`,
						file: files.id,
						name: files.name,
					})
					.from(c)
					.innerJoin(user, eq(user.id, c.actorId))
					.leftJoin(offices, eq(offices.id, c.officeId))
					.leftJoin(
						files,
						and(eq(files.id, c.evidence), visibleVersion(a, "contact")),
					)
					.where(
						and(
							scope,
							eq(c[anchor.kind], anchor.id),
							isNull(c.thread),
							isNull(c.withdrawnAt),
						),
					)
					.orderBy(sql`${c.occurred} desc`);
	const options = access.edit
		? await choices(
				db,
				a,
				anchor.kind === "thread" ? category : "thread",
				edit,
				search,
			)
		: [];
	const documents =
		access.edit && anchor.kind !== "thread"
			? await db
					.select({ id: files.id, name: files.name, version: files.version })
					.from(files)
					.where(and(edit, attachable(a, "contact")))
					.orderBy(files.name, files.id)
			: [];
	const sources: { id: string; kind: Kind; label: string }[] = [];
	if (anchor.kind === "entry") {
		const charges = await db
			.select({
				id: invoices.id,
				label: sql<string>`concat(${invoices.snapshot}#>>'{policy,prefix}',${invoices.number})`,
			})
			.from(invoices)
			.where(
				and(
					scope,
					can(a, "accounting.view"),
					sql`${anchor.id} in (${invoices.entryId},${invoices.voidEntryId})`,
				),
			);
		const bills = await db
			.select({ id: payables.id, label: payables.invoiceNumber })
			.from(payables)
			.where(
				and(
					scope,
					rights(a).bills,
					sql`(${anchor.id} in (${payables.entryId},${payables.voidEntryId}) or exists(select 1 from payable_payment pm where ${anchor.id} in (pm.entry_id,pm.void_entry_id) and pm.payable_id=${payables.id}))`,
				),
			);
		for (const item of charges) sources.push({ ...item, kind: "invoice" });
		for (const item of bills) sources.push({ ...item, kind: "payable" });
	}
	return { linked, contacts, options, documents, sources, edit: access.edit };
}

export async function change(db: Database, a: Actor, input: Command) {
	a = under(a, "correspondence.manage");
	return db.transaction(async (tx) => {
		const thread = input.action === "log" ? null : input.thread;
		const actorId = a.userId,
			officeId = a.officeId;
		const { kind, id } = input.target;
		if (kind === "matter" && input.action === "log")
			throw new PublicError("Check access and refresh.");
		const guard = sql<boolean>`(${manage(a)} and ${permitted(a, input.target)} and ${thread ? editThread(a, thread) : sql`true`})`;
		const [ok] = await tx
			.select({ id: user.id })
			.from(user)
			.where(and(guard, eq(user.id, a.userId)));
		if (!ok) throw new PublicError("Check access and refresh.");
		let result: { id: string } | undefined;
		if (input.action === "withdraw") {
			[result] = await tx
				.update(c)
				.set({
					withdrawnBy: a.userId,
					withdrawnAt: new Date(),
					reason: input.reason,
				})
				.where(
					and(
						guard,
						eq(c.id, input.id),
						eq(c[kind], id),
						thread ? eq(c.thread, thread) : isNull(c.thread),
						isNull(c.withdrawnAt),
					),
				)
				.returning({ id: c.id });
		} else {
			if (input.action === "log" && input.evidence) {
				const [document] = await tx
					.select({ id: files.id })
					.from(files)
					.where(
						and(guard, eq(files.id, input.evidence), attachable(a, "contact")),
					);
				if (!document) throw new PublicError("Check access and refresh.");
			}
			const record =
				input.action === "link"
					? { channel: "email" as const, thread }
					: {
							channel: input.channel,
							occurred: input.occurred,
							direction: input.direction,
							summary: input.summary,
							contact: input.contact,
							evidence: input.evidence,
						};
			[result] = await tx
				.insert(c)
				.values({ ...record, [kind]: id, actorId, officeId })
				.returning({ id: c.id });
		}
		if (!result) throw new PublicError("Check access and refresh.");
		await appendAuditEvent(tx, {
			actor: createAuditActor("user", a.userId),
			subject: createAuditSubject("correspondence", result.id),
			action: `correspondence.${input.action}`,
			metadata: { officeId: a.officeId ?? null },
		});
		return result.id;
	});
}
