import {
	and,
	asc,
	desc,
	eq,
	getTableColumns,
	inArray,
	isNull,
	ne,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import {
	matterEntries as entries,
	documentVersions as files,
	instruments,
	matterFiles,
	matters,
	offices,
	parcels,
	matterParties as parties,
	people,
	properties,
	matterSubjects as subjects,
	workItems as tasks,
	workUpdates as updates,
	user,
	vendors,
} from "#/db/schema";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { type Actor, can, elevated, under } from "../access/access-sql.server";
import {
	invitationLink,
	type NamedMail,
	queueMail,
} from "../account/mail.server";
import { allowed, choices } from "../correspondence/links.server";
import { attachable, visibleVersion } from "../documents/publications.server";
import { wants } from "../notifications/choices.server";
import {
	type Database,
	dayOf,
	ensure,
	today,
} from "../properties/access.server";
import { finder, shortAddress } from "../properties/address";
import { pathOf } from "../references/kinds";
import { referenceFor } from "../references/references.server";
import { sentBy } from "../site/name.server";
import { manageable, readable, readsAny, writable } from "./access.server";
import {
	type Change,
	type ChoiceQuery,
	type Filter,
	type SubjectKind,
	subjectKinds,
} from "./input";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
const author = (a: Actor) => ({
	actorId: a.userId,
	actingOfficeId: a.officeId ?? null,
});
const audit = (
	tx: Pick<Database, "insert">,
	a: Actor,
	action: string,
	id: string,
	metadata: Record<string, string | number> = {},
) =>
	appendAuditEvent(tx, {
		actor: createAuditActor("user", a.userId),
		subject: createAuditSubject("matter", id),
		action: `matter.${action}`,
		metadata: { officeId: a.officeId ?? null, ...metadata },
	});
// Records of this association's own land and papers open with the homes.
const registered = (a: Actor, kind: SubjectKind, id: string) =>
	kind === "parcel"
		? sql<boolean>`exists(select 1 from ${parcels} where ${parcels.id}=${id} and ${can(a, "properties.view")})`
		: kind === "instrument"
			? sql<boolean>`exists(select 1 from ${instruments} where ${instruments.id}=${id} and ${can(a, "properties.view")})`
			: allowed(a, kind, id);
const nextDue = sql<
	string | null
>`(select min(t.due_on)::text from office_task t where t.matter_id=matter.id and t.status<>'complete')`;

export async function listMatters(db: Database, a: Actor, input: Filter) {
	const rule = readable(a, sql`matter.id`);
	const [rights] = await db
		.select({
			any: readsAny(a),
			manage: can(a, "matters.manage"),
			debts: can(a, "accounting.view"),
			homes: can(a, "properties.view"),
		})
		.from(sql`(values(1)) as rights`);
	ensure(rights.any);
	const rows = await db
		.select({
			id: matters.id,
			title: matters.title,
			kind: matters.kind,
			status: matters.status,
			revision: matters.revision,
			manages: manageable(a, sql`matter.id`),
			sensitivity: matters.sensitivity,
			office: offices.title,
			createdAt: matters.createdAt,
			closedAt: matters.closedAt,
			outcome: matters.outcome,
			due: nextDue,
			questions: sql<number>`(select count(*)::int from matter_entry q where q.matter_id=matter.id and q.kind='question' and not exists(select 1 from matter_entry r where r.refers_to=q.id and r.kind='answer'))`,
			last: sql<
				string | null
			>`(select max(e.occurred_on)::text from matter_entry e where e.matter_id=matter.id)`,
		})
		.from(matters)
		.leftJoin(offices, eq(offices.id, matters.officeId))
		.where(
			and(
				rule,
				input.about
					? sql`exists(select 1 from ${subjects} where ${subjects.matterId}=matter.id and ${subjects.removedAt} is null and ${subjects[input.about.kind]}=${input.about.id})`
					: input.status === "closed"
						? eq(matters.status, "closed")
						: input.status === "board"
							? sql`(${matters.status}<>'closed' or ${matters.closedAt}>statement_timestamp()-interval '30 days')`
							: ne(matters.status, "closed"),
				input.kind ? eq(matters.kind, input.kind) : undefined,
			),
		)
		.orderBy(sql`${nextDue} asc nulls last`, desc(matters.createdAt));
	const about = rows.length
		? await named(
				db,
				rows.map((r) => r.id),
			)
		: [];
	const found = finder(input.search);
	return {
		rights,
		rows: rows
			.map((row) => ({
				...row,
				subjects: about.filter((s) => s.matterId === row.id),
			}))
			.filter((row) => found(row.title, ...row.subjects.map((s) => s.label))),
		offices: rights.manage
			? await db
					.select({ id: offices.id, title: offices.title })
					.from(offices)
					.where(can(a, "matters.manage"))
					.orderBy(asc(offices.title))
			: [],
	};
}
// What matters are about. Call it only with matters the person can open.
async function named(db: Pick<Database, "select">, ids: string[]) {
	const rows = await db
		.select({
			id: subjects.id,
			matterId: subjects.matterId,
			property: subjects.property,
			person: subjects.person,
			vendor: subjects.vendor,
			parcel: subjects.parcel,
			instrument: subjects.instrument,
			street: properties.streetAddress,
			name: people.name,
			company: vendors.displayName,
			number: parcels.number,
			land: parcels.label,
			paper: instruments.title,
		})
		.from(subjects)
		.leftJoin(properties, eq(properties.id, subjects.property))
		.leftJoin(people, eq(people.id, subjects.person))
		.leftJoin(vendors, eq(vendors.id, subjects.vendor))
		.leftJoin(parcels, eq(parcels.id, subjects.parcel))
		.leftJoin(instruments, eq(instruments.id, subjects.instrument))
		.where(and(inArray(subjects.matterId, ids), isNull(subjects.removedAt)))
		.orderBy(asc(subjects.createdAt), asc(subjects.id));
	return rows.map((r) => {
		const kind = (Object.keys(subjectKinds) as SubjectKind[]).find(
			(k) => r[k],
		) as SubjectKind;
		const land = [r.land, r.number].filter(Boolean).join(" · ");
		return {
			id: r.id,
			matterId: r.matterId,
			kind,
			record: r[kind] as string,
			label:
				(r.street && shortAddress(r.street)) ||
				r.name ||
				r.company ||
				land ||
				r.paper ||
				"",
		};
	});
}

export async function readMatter(db: Database, a: Actor, id: string) {
	return db.transaction(async (tx) => {
		const [matter] = await tx
			.select({
				id: matters.id,
				title: matters.title,
				kind: matters.kind,
				status: matters.status,
				sensitivity: matters.sensitivity,
				officeId: matters.officeId,
				office: offices.title,
				summary: matters.summary,
				outcome: matters.outcome,
				closingNote: matters.closingNote,
				closedAt: matters.closedAt,
				createdAt: matters.createdAt,
				opener: user.name,
				revision: matters.revision,
				writes: writable(a, sql`matter.id`),
				manages: manageable(a, sql`matter.id`),
			})
			.from(matters)
			.innerJoin(user, eq(user.id, matters.actorId))
			.leftJoin(offices, eq(offices.id, matters.officeId))
			.where(and(eq(matters.id, id), readable(a, sql`matter.id`)));
		ensure(matter);
		// Nobody reads a matter without a trace.
		await audit(tx, a, "read", id);
		const log = await tx
			.select({
				id: entries.id,
				kind: entries.kind,
				occurredOn: entries.occurredOn,
				party: entries.party,
				body: entries.body,
				refersTo: entries.refersTo,
				createdAt: entries.createdAt,
				author: user.name,
				office: offices.title,
			})
			.from(entries)
			.innerJoin(user, eq(user.id, entries.actorId))
			.leftJoin(offices, eq(offices.id, entries.actingOfficeId))
			.where(eq(entries.matterId, id))
			.orderBy(
				desc(entries.occurredOn),
				desc(entries.createdAt),
				asc(entries.id),
			);
		const attached = await tx
			.select({
				entryId: matterFiles.entryId,
				id: files.id,
				name: files.name,
				// Evidence of the matter opens with it. A library document keeps its
				// own readers.
				visible: sql<boolean>`(${visibleVersion(a, "matter")} or ${attachable(a, "matter")})`,
			})
			.from(matterFiles)
			.innerJoin(entries, eq(entries.id, matterFiles.entryId))
			.innerJoin(files, eq(files.id, matterFiles.versionId))
			.where(eq(entries.matterId, id))
			.orderBy(asc(files.name), asc(files.id));
		const members = await tx
			.select({
				id: parties.id,
				userId: parties.userId,
				name: user.name,
				role: parties.role,
				write: parties.write,
				endsOn: parties.endsOn,
				revokedAt: parties.revokedAt,
				active: sql<boolean>`${parties.revokedAt} is null and (${parties.endsOn} is null or ${parties.endsOn}>${today}) and ${elevated(parties.userId)}`,
			})
			.from(parties)
			.innerJoin(user, eq(user.id, parties.userId))
			.where(eq(parties.matterId, id))
			.orderBy(asc(parties.createdAt), asc(parties.id));
		const actions = await tx
			.select({
				id: tasks.id,
				title: tasks.title,
				dueOn: tasks.dueOn,
				status: tasks.status,
				revision: tasks.revision,
				note: sql<
					string | null
				>`(select u.note from office_task_update u where u.task_id=office_task.id order by u.created_at desc limit 1)`,
			})
			.from(tasks)
			.where(eq(tasks.matterId, id))
			.orderBy(sql`${tasks.status}='complete'`, asc(tasks.dueOn));
		return {
			...matter,
			subjects: await named(tx, [id]),
			entries: log.map((entry) => ({
				...entry,
				files: attached
					.filter((f) => f.entryId === entry.id)
					.map((f) => ({
						id: f.visible ? f.id : null,
						name: f.visible ? f.name : null,
					})),
			})),
			parties: members,
			actions,
			documents: matter.writes
				? await tx
						.select({ id: files.id, name: files.name, version: files.version })
						.from(files)
						.where(attachable(a, "matter"))
						.orderBy(asc(files.name), asc(files.id))
						.limit(500)
				: [],
			accounts: matter.manages
				? await tx
						.select({
							id: user.id,
							name: user.name,
							email: user.email,
						})
						.from(user)
						.where(
							and(
								manageable(a, id),
								elevated(user.id),
								sql`not exists(select 1 from ${parties} where ${parties.matterId}=${id}::uuid and ${parties.userId}=${user.id} and ${parties.revokedAt} is null)`,
							),
						)
						.orderBy(asc(user.name), asc(user.id))
				: [],
		};
	});
}
export async function findSubjects(
	db: Database,
	a: Actor,
	{ kind, search }: ChoiceQuery,
) {
	const scope = can(a, "matters.manage");
	if (kind !== "parcel" && kind !== "instrument")
		return choices(db, a, kind, scope, search);
	const found = finder(search);
	const rows =
		kind === "parcel"
			? await db
					.select({
						id: parcels.id,
						label: sql<string>`concat_ws(' · ',${parcels.label},${parcels.number})`,
					})
					.from(parcels)
					.where(
						and(scope, can(a, "properties.view"), eq(parcels.common, true)),
					)
					.orderBy(asc(parcels.number))
			: await db
					.select({
						id: instruments.id,
						label: sql<string>`concat_ws(' · ',${instruments.title},${instruments.recordedOn}::text,coalesce(${instruments.instrument},${instruments.book}))`,
					})
					.from(instruments)
					.where(and(scope, can(a, "properties.view")))
					.orderBy(desc(instruments.recordedOn));
	return rows.filter((r) => found(r.label)).slice(0, 60);
}

async function office(tx: Tx, id: string | null) {
	if (!id) return;
	const [row] = await tx
		.select({ id: offices.id })
		.from(offices)
		.where(eq(offices.id, id));
	ensure(row);
}
// A person who shuts a matter away from themselves could not undo it.
async function still(tx: Tx, a: Actor, id: string) {
	const [row] = await tx
		.select({ ok: manageable(a, id) })
		.from(sql`(values(1)) as rights`);
	ensure(
		row.ok,
		"You could not open this matter yourself. Add yourself to its people first, or choose readers that include you. A debt also needs the right to see the accounts, and a home the right to see properties.",
	);
}
// Tells a person that they were added. What the matter is about stays behind
// the sign-in, because mail is read by others.
const notice =
	(to: { name: string; email: string }, reference: string): NamedMail =>
	(name) => ({
		kind: "account.invitation",
		to: to.email,
		subject: `You were added to a matter at ${name}`,
		text: [
			`${to.name}, the association added you to one of its matters.`,
			`Open ${invitationLink(`/sign-in?redirect=${encodeURIComponent(pathOf(reference))}`, to.email)}`,
			`Sign in with this email address, ${to.email}.`,
			"If you did not expect this message, contact the association.",
			sentBy(name, "somebody added you to a matter"),
		].join("\n\n"),
	});
export async function changeMatter(
	db: Database,
	a: Actor,
	x: Change,
	mail = queueMail,
) {
	return db.transaction(async (tx) => {
		const named = (d: { sensitivity: string; officeId: string | null }) =>
			ensure(
				d.sensitivity !== "named" || d.officeId,
				"Choose the responsible office. It inherits a matter for named people.",
			);
		if (x.action === "open") {
			const [may] = await tx
				.select({
					ok: sql<boolean>`(${can(a, "matters.manage")} and ${can(a, "matters.view")})`,
				})
				.from(sql`(values(1)) as rights`);
			ensure(may.ok);
			a = under(a, "matters.manage", undefined, x.details.officeId);
			named(x.details);
			await office(tx, x.details.officeId);
			const [saved] = await tx
				.insert(matters)
				.values({ ...author(a), ...x.details })
				.returning({ id: matters.id });
			if (x.details.sensitivity === "named")
				await tx.insert(parties).values({
					...author(a),
					matterId: saved.id,
					userId: a.userId,
					role: "Opened the matter",
					write: true,
				});
			for (const s of x.subjects) await link(tx, a, saved.id, s);
			await still(tx, a, saved.id);
			await audit(tx, a, "open", saved.id);
			return saved.id;
		}
		// An entry needs less than any other change.
		const rule = x.action === "entry" ? writable : manageable;
		const [matter] = await tx
			.select()
			.from(matters)
			.where(and(eq(matters.id, x.id), rule(a, sql`matter.id`)))
			.for("update");
		ensure(matter);
		const { id } = matter;
		a = under(a, "matters.manage", undefined, matter.officeId);
		if ("revision" in x && x.action !== "done")
			ensure(x.revision === matter.revision);
		const save = (values: Partial<typeof matters.$inferInsert>) =>
			tx
				.update(matters)
				.set({ ...values, revision: matter.revision + 1 })
				.where(eq(matters.id, id));
		const note = (kind: "note" | "decision", body: string) =>
			tx.insert(entries).values({
				...author(a),
				matterId: id,
				kind,
				occurredOn: sql`${today}`,
				body,
			});
		const open = () =>
			ensure(
				matter.status !== "closed",
				"This matter is closed. Reopen it first.",
			);
		switch (x.action) {
			case "edit":
				open();
				named(x.details);
				await office(tx, x.details.officeId);
				await save(x.details);
				await tx
					.update(tasks)
					.set({
						officeId: x.details.officeId,
						revision: sql`${tasks.revision}+1`,
					})
					.where(
						and(
							eq(tasks.matterId, id),
							ne(tasks.status, "complete"),
							sql`${tasks.officeId} is distinct from ${x.details.officeId}::uuid`,
						),
					);
				await still(tx, a, id);
				break;
			case "status":
				await save({
					status: x.status,
					closedAt: null,
					closedBy: null,
					outcome: null,
					closingNote: null,
				});
				if (matter.status === "closed")
					await note("note", "The matter was opened again.");
				break;
			case "close": {
				open();
				await save({
					status: "closed",
					outcome: x.outcome,
					closingNote: x.note || null,
					closedAt: new Date(),
					closedBy: a.userId,
				});
				await note(
					"decision",
					[`Closed. Outcome: ${x.outcome}`, x.note].filter(Boolean).join("\n"),
				);
				const pending = await tx
					.update(tasks)
					.set({ status: "complete", revision: sql`${tasks.revision}+1` })
					.where(and(eq(tasks.matterId, id), ne(tasks.status, "complete")))
					.returning();
				if (pending.length)
					await tx.insert(updates).values(
						pending.map((t) => ({
							taskId: t.id,
							createdBy: a.userId,
							status: t.status,
							officeId: t.officeId,
							dueOn: t.dueOn,
							note: "The matter was closed.",
						})),
					);
				break;
			}
			case "link":
				await link(tx, a, id, x.subject);
				await still(tx, a, id);
				break;
			case "unlink": {
				const [gone] = await tx
					.update(subjects)
					.set({ removedAt: new Date(), removedBy: a.userId })
					.where(
						and(
							eq(subjects.id, x.subjectId),
							eq(subjects.matterId, id),
							isNull(subjects.removedAt),
						),
					)
					.returning({ id: subjects.id });
				ensure(gone);
				break;
			}
			case "entry": {
				const [earlier] = x.refersTo
					? await tx
							.select({ kind: entries.kind })
							.from(entries)
							.where(and(eq(entries.id, x.refersTo), eq(entries.matterId, id)))
					: [];
				ensure(!x.refersTo || earlier);
				ensure(
					x.kind !== "answer" || earlier?.kind === "question",
					"Choose the question this answers.",
				);
				const [day] = await tx
					.select({ ok: sql<boolean>`${x.occurredOn}::date<=${today}` })
					.from(sql`(values(1)) as rights`);
				ensure(
					day.ok,
					"Record what has happened. Put what comes next under next actions.",
				);
				const [saved] = await tx
					.insert(entries)
					.values({
						...author(a),
						matterId: id,
						kind: x.kind,
						occurredOn: x.occurredOn,
						party: x.party || null,
						body: x.body,
						refersTo: x.refersTo,
					})
					.returning({ id: entries.id });
				const ids = [...new Set(x.files)];
				if (ids.length) {
					const usable = await tx
						.select({ id: files.id })
						.from(files)
						.where(and(inArray(files.id, ids), attachable(a, "matter")));
					ensure(usable.length === ids.length);
					await tx
						.insert(matterFiles)
						.values(ids.map((versionId) => ({ entryId: saved.id, versionId })));
				}
				break;
			}
			case "next": {
				open();
				await tx.insert(tasks).values({
					matterId: id,
					title: x.title,
					dueOn: x.dueOn,
					officeId: matter.officeId,
					createdBy: a.userId,
				});
				break;
			}
			case "done": {
				const [task] = await tx
					.update(tasks)
					.set({ status: "complete", revision: x.revision + 1 })
					.where(
						and(
							eq(tasks.id, x.taskId),
							eq(tasks.matterId, id),
							eq(tasks.revision, x.revision),
							ne(tasks.status, "complete"),
						),
					)
					.returning();
				ensure(task);
				await tx.insert(updates).values({
					taskId: task.id,
					createdBy: a.userId,
					status: task.status,
					officeId: task.officeId,
					dueOn: task.dueOn,
					note: x.note,
				});
				break;
			}
			case "invite": {
				const [account] = await tx
					.select({
						name: user.name,
						email: user.email,
						// Drizzle drops the table of a column in a single-table selection.
						ok: elevated(sql`"user".id`),
						later: sql<boolean>`${x.endsOn}::date is null or ${x.endsOn}::date>${today}`,
						told: wants(sql`"user".id`, "matters.added", "email"),
					})
					.from(user)
					.where(eq(user.id, x.userId));
				ensure(
					account?.ok,
					"Residents cannot be added. Invite an adviser under Offices and access first.",
				);
				ensure(account.later, "Choose a later last day.");
				await tx.insert(parties).values({
					...author(a),
					matterId: id,
					userId: x.userId,
					role: x.role,
					write: x.write,
					endsOn: x.endsOn,
				});
				if (account.told)
					await mail(notice(account, await referenceFor(tx, id)), tx);
				break;
			}
			case "remove": {
				const [gone] = await tx
					.update(parties)
					.set({ revokedAt: new Date(), revokedBy: a.userId })
					.where(
						and(
							eq(parties.id, x.partyId),
							eq(parties.matterId, id),
							isNull(parties.revokedAt),
						),
					)
					.returning({ id: parties.id });
				ensure(gone);
				break;
			}
		}
		await audit(tx, a, x.action, id);
		return id;
	});
}
async function link(
	tx: Tx,
	a: Actor,
	matterId: string,
	{ kind, id }: { kind: SubjectKind; id: string },
) {
	const [seen] = await tx
		.select({ ok: registered(a, kind, id) })
		.from(sql`(values(1)) as rights`);
	ensure(seen.ok);
	await tx
		.insert(subjects)
		.values({ ...author(a), matterId, [kind]: id })
		.onConflictDoNothing();
}

// Everything in the matters of a period that this person can open, for a
// package of records. A file they cannot open is listed by its entry only.
export async function matterRecords(
	tx: Pick<Database, "select" | "selectDistinct">,
	a: Actor,
	{ from, through }: { from: string; through: string },
	limit: number,
) {
	const within = (day: SQLWrapper) =>
		sql`${day} between ${from}::date and ${through}::date`;
	const selected = await tx
		.select()
		.from(matters)
		.where(
			and(
				readable(a, sql`matter.id`),
				sql`(${within(sql`${dayOf(sql`matter.created_at`)}::date`)} or exists(select 1 from matter_entry e where e.matter_id=matter.id and ${within(sql`e.occurred_on`)}))`,
			),
		)
		.orderBy(asc(matters.createdAt), asc(matters.id))
		.limit(limit);
	const ids = selected.map((m) => m.id);
	const inside = (column: Parameters<typeof inArray>[0]) =>
		inArray(column, ids);
	return {
		matters: selected,
		subjects: ids.length ? await named(tx, ids) : [],
		entries: await tx
			.select({
				...getTableColumns(entries),
				author: user.name,
				office: offices.title,
			})
			.from(entries)
			.innerJoin(user, eq(user.id, entries.actorId))
			.leftJoin(offices, eq(offices.id, entries.actingOfficeId))
			.where(inside(entries.matterId))
			.orderBy(asc(entries.occurredOn), asc(entries.createdAt))
			.limit(limit),
		people: await tx
			.select({ ...getTableColumns(parties), name: user.name })
			.from(parties)
			.innerJoin(user, eq(user.id, parties.userId))
			.where(inside(parties.matterId))
			.orderBy(asc(parties.createdAt))
			.limit(limit),
		actions: await tx
			.select()
			.from(tasks)
			.where(inside(tasks.matterId))
			.orderBy(asc(tasks.id))
			.limit(limit),
		progress: await tx
			.select(getTableColumns(updates))
			.from(updates)
			.innerJoin(tasks, eq(tasks.id, updates.taskId))
			.where(inside(tasks.matterId))
			.orderBy(asc(updates.createdAt))
			.limit(limit),
		attachments: await tx
			.select({
				entryId: matterFiles.entryId,
				versionId: matterFiles.versionId,
			})
			.from(matterFiles)
			.innerJoin(entries, eq(entries.id, matterFiles.entryId))
			.where(inside(entries.matterId))
			.limit(limit),
		files: await tx
			.selectDistinct({
				id: files.id,
				name: files.name,
				storageKey: files.storageKey,
				sha256: files.sha256,
			})
			.from(files)
			.innerJoin(matterFiles, eq(matterFiles.versionId, files.id))
			.innerJoin(entries, eq(entries.id, matterFiles.entryId))
			.where(and(inside(entries.matterId), visibleVersion(a)))
			.limit(1001),
	};
}
