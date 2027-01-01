import {
	textToDocument,
	validateEditorDocument,
} from "@formless63/editor-core";
import {
	and,
	asc,
	desc,
	eq,
	getTableColumns,
	inArray,
	isNull,
	or,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import {
	documentVersions as files,
	accessGrants as grants,
	matters,
	offices,
	properties,
	votes,
} from "#/db/schema";
import {
	type Actor,
	assigned,
	can,
	inForce,
	inOffice,
	publicSiteEnabled,
	reaches,
	verified,
} from "#/features/access/access-sql.server";
import {
	attachable,
	libraryVersion,
	visibleVersion,
} from "#/features/documents/publications.server";
import {
	canViewHome,
	type Database,
	denied,
	ensure,
	zone,
} from "#/features/properties/access.server";
import { isPublic } from "#/lib/public-error";
import { fileLinks } from "../documents/browse.server";
import { readable as matterReadable } from "../matters/access.server";
import { shortAddress } from "../properties/address";
import { meetingResults } from "../voting/outcome.server";
import { change, topics } from "./input";
import {
	meetingAttendance as attendance,
	meetingConflicts as conflicts,
	meetings as m,
	meetingResolutions as resolutions,
	workItems as tasks,
	workUpdates as updates,
} from "./schema";

const released = sql<boolean>`${m.approvedAt} is not null and ${m.cancelledAt} is null`;
export function readable(a: Actor | null) {
	const open = sql`(${m.audience}='public' and ${publicSiteEnabled()})`;
	if (!a) return and(released, open);
	return and(
		released,
		or(
			open,
			sql`(${verified(a)} and exists(select 1 from ${grants} where ${assigned(a)} and ${grants.action}='meetings.view' and ${grants.mailboxId} is null and
 ((${m.audience} in ('committee','officer','board') and ${grants.role}=${m.audience} and ${grants.propertyId} is null)
 or (${m.audience}='members' and ${grants.role} in ('owner','resident') and ${grants.propertyId} is not null and ${canViewHome(a, sql`${grants.propertyId}::uuid`)}))))`,
		),
	);
}
// A reason written for the person making the change. Anything else stays generic.
export const explanation = (error: unknown) =>
	isPublic(error) && error.message !== denied ? error.message : undefined;
const voteBlocks =
	"A vote is open for this meeting. Close and lock it or void it under Voting before changing the date, time, meeting type or audience, or cancelling.";
// Call with the meeting row locked. Opening a vote waits for the same lock.
async function ensureNoOpenVote(tx: Database, meetingId: string) {
	const [open] = await tx
		.select({ id: votes.id })
		.from(votes)
		.where(and(eq(votes.meetingId, meetingId), eq(votes.status, "open")))
		.limit(1);
	ensure(!open, voteBlocks);
}
export const staff = (a: Actor) =>
	or(can(a, "meetings.manage"), can(a, "meetings.approve"));
export function resolutionEligible(a: Actor, id: string | SQLWrapper) {
	return sql<boolean>`exists(select 1 from ${resolutions} join ${m} on meeting.id=meeting_resolution.meeting_id where meeting_resolution.id=${id} and ${resolutions.decision}='adopted' and ${m.minutesApprovedAt} is not null and (${readable(a)} or ${staff(a)}))`;
}
// Name the attached files the person can open, and drop the others. A meeting
// refers to a library document and a checklist update has evidence. Asked once
// for all rows, because the access rule is costly to repeat for each.
async function withFiles<T extends { evidenceId: string | null }>(
	db: Database,
	rows: T[],
	rule: SQL<boolean>,
) {
	const ids = rows.flatMap((row) => row.evidenceId ?? []);
	const readable = ids.length
		? await db
				.select({ id: files.id, name: files.name })
				.from(files)
				.where(and(inArray(files.id, ids), rule))
		: [];
	const names = new Map(readable.map((file) => [file.id, file.name]));
	return rows.map((row) => {
		const fileName = names.get(row.evidenceId ?? "") ?? null;
		return {
			...row,
			fileName,
			evidenceId: fileName === null ? null : row.evidenceId,
		};
	});
}
export async function calendar(db: Database, a: Actor | null, id?: string) {
	const rows = await db
		.select({
			id: m.id,
			title: m.title,
			kind: m.kind,
			location: m.location,
			remoteUrl: m.remoteUrl,
			startsAt: m.startsAt,
			endsAt: m.endsAt,
			agenda: m.agenda,
			revision: m.revision,
			approvedAt: m.approvedAt,
			past: sql<boolean>`${m.endsAt}<statement_timestamp()`,
			zone: sql<string>`${zone}`,
			evidenceId: m.evidenceId,
			minutes: sql<
				string | null
			>`case when ${m.minutesApprovedAt} is not null then ${m.minutes} end`,
			decisions: sql<
				{ title: string; decision: string; rationale: string }[]
			>`coalesce((select json_agg(json_build_object('title',r.title,'decision',r.decision,'rationale',r.rationale) order by r.created_at) from meeting_resolution r where r.meeting_id=meeting.id and ${m.minutesApprovedAt} is not null),'[]')`,
		})
		.from(m)
		.where(and(readable(a), id ? eq(m.id, id) : undefined))
		// The next one first, and after those to come the latest.
		.orderBy(
			sql`${m.endsAt}<statement_timestamp()`,
			sql`case when ${m.endsAt}>=statement_timestamp() then ${m.startsAt} end`,
			desc(m.startsAt),
		);
	const results = await meetingResults(
		db,
		a,
		rows.map((row) => row.id),
	);
	const named = await withFiles(db, rows, libraryVersion(a));
	const link = await fileLinks(
		db,
		a,
		named.map((row) => row.evidenceId),
	);
	return named.map((row) => ({
		...row,
		fileHref: row.evidenceId && link(row.evidenceId),
		results: results.filter((result) => result.meetingId === row.id),
	}));
}
const manages = (a: Actor) => can(a, "checklists.manage");
// The next step of a matter also needs the right to open that matter.
export const works = (a: Actor) =>
	and(
		or(manages(a), reaches(a, "checklists.work", tasks.officeId)),
		or(isNull(tasks.matterId), matterReadable(a, tasks.matterId)),
	);
export async function workspace(db: Database, a: Actor) {
	const scheduled = await db
		.select({
			id: m.id,
			title: m.title,
			kind: m.kind,
			audience: m.audience,
			location: m.location,
			remoteUrl: m.remoteUrl,
			startsAt: m.startsAt,
			endsAt: m.endsAt,
			remindAt: m.remindAt,
			agenda: m.agenda,
			revision: m.revision,
			approvedAt: m.approvedAt,
			cancelledAt: m.cancelledAt,
			minutes: m.minutes,
			recordRevision: m.recordRevision,
			minutesApprovedAt: m.minutesApprovedAt,
			// Name the tables. Drizzle leaves them out of single-table selections.
			openVotes: sql<number>`(select count(*)::int from vote_contest c where c.meeting_id=meeting.id and c.status='open')`,
			// Homes present at the meeting or taking part in one of its votes, each
			// counted once. A returned secret ballot counts like a recorded one.
			representedHomes: sql<number>`(select count(*)::int from (
 select present.property_id from meeting_attendance present where present.meeting_id=meeting.id and present.property_id is not null
 union select interest.property_id from voting_seat interest join vote_contest c on c.id=interest.contest_id
 where c.meeting_id=meeting.id and c.status in ('open','locked','certified') and interest.state='eligible' and interest.property_id is not null
 and (exists(select 1 from vote_participation used where used.seat_id=interest.id and used.voided_at is null)
 or exists(select 1 from vote_ballot_issue given where given.seat_id=interest.id and given.voided_at is null and given.returned_on is not null))) homes)`,
			preparedVotes: sql<number>`(select count(*)::int from vote_contest c where c.meeting_id=meeting.id and c.status in ('draft','review') and c.meeting_revision>=meeting.terms_revision)`,
			evidenceId: m.evidenceId,
		})
		.from(m)
		.where(staff(a))
		.orderBy(desc(m.startsAt));
	const named = await withFiles(db, scheduled, libraryVersion(a));
	const link = await fileLinks(
		db,
		a,
		named.map((row) => row.evidenceId),
	);
	const rows = named.map((row) => ({
		...row,
		fileHref: row.evidenceId && link(row.evidenceId),
	}));
	const attendees = await db
		.select({
			id: attendance.id,
			meetingId: attendance.meetingId,
			name: attendance.name,
			method: attendance.method,
			createdAt: attendance.createdAt,
			property: properties.streetAddress,
		})
		.from(attendance)
		.leftJoin(properties, eq(properties.id, attendance.propertyId))
		.where(staff(a))
		.orderBy(asc(attendance.createdAt));
	const decisions = await db.select().from(resolutions).where(staff(a));
	const disclosures = await db.select().from(conflicts).where(staff(a));
	const items = await db
		.select({
			...getTableColumns(tasks),
			matter: matters.title,
		})
		.from(tasks)
		.leftJoin(matters, eq(matters.id, tasks.matterId))
		.where(works(a))
		.orderBy(desc(tasks.year), asc(tasks.dueOn), asc(tasks.title));
	const recorded = await db
		.select({
			id: updates.id,
			taskId: updates.taskId,
			note: updates.note,
			updatedAt: updates.createdAt,
			status: updates.status,
			officeId: updates.officeId,
			dueOn: updates.dueOn,
			evidenceId: updates.evidenceId,
		})
		.from(updates)
		.innerJoin(tasks, eq(tasks.id, updates.taskId))
		.where(works(a))
		.orderBy(desc(updates.createdAt));
	const history = await withFiles(db, recorded, visibleVersion(a, "task"));
	const officesList = await db
		.select({
			id: offices.id,
			title: offices.title,
			// Drizzle leaves the table out of a single-table selection, and this one
			// then compared a term with itself.
			filled: sql<boolean>`exists(select 1 from office_term held where held.office_id="office"."id" and ${inForce("held")})`,
			// An office this person acts for.
			mine: a.officeId ? inOffice(a, offices.id) : sql<boolean>`false`,
		})
		.from(offices)
		.where(or(manages(a), can(a, "checklists.work")));
	const documents = await db
		.select({ id: files.id, name: files.name, version: files.version })
		.from(files)
		.where(and(libraryVersion(a), staff(a)))
		.orderBy(desc(files.createdAt));
	const taskFiles = await db
		.select({ id: files.id, name: files.name, version: files.version })
		.from(files)
		.where(
			and(attachable(a, "task"), or(manages(a), can(a, "checklists.work"))),
		)
		.orderBy(desc(files.createdAt));
	const results = await meetingResults(
		db,
		a,
		rows.map((row) => row.id),
	);
	return {
		rows,
		results,
		attendees: attendees.map((row) => ({
			...row,
			property: row.property && shortAddress(row.property),
		})),
		decisions,
		disclosures,
		items,
		history,
		offices: officesList,
		documents,
		taskFiles,
		calendar: await calendar(db, a),
	};
}
export function validateBody(body: string) {
	ensure(
		validateEditorDocument(textToDocument(body)).success &&
			!/rich-(resource|task):/i.test(body),
	);
}
export async function update(db: Database, a: Actor, input: unknown) {
	const x = change.parse(input);
	return db.transaction(async (tx) => {
		const createdBy = a.userId;
		const auth = async (condition: SQLWrapper | undefined) => {
			const [allowed] = await tx
				.select({ ok: sql<boolean>`${condition}` })
				.from(sql`(values(1)) as permissions`);
			ensure(allowed.ok);
		};
		if ("evidenceId" in x && x.evidenceId)
			await auth(
				sql`exists(select 1 from ${files} where ${files.id}=${x.evidenceId} and ${x.action === "progress" ? attachable(a, "task") : libraryVersion(a)})`,
			);
		if (x.action === "cycle") {
			await auth(manages(a));
			await tx
				.insert(tasks)
				.values(topics.map((title) => ({ createdBy, title, year: x.year })))
				.onConflictDoNothing();
			return;
		}
		if (x.action === "progress") {
			if (x.assignment) await auth(manages(a));
			const [item] = await tx
				.update(tasks)
				.set({
					status: x.status,
					revision: x.revision + 1,
					...(x.assignment
						? {
								officeId: x.assignment.officeId || null,
								dueOn: x.assignment.dueOn || null,
							}
						: {}),
				})
				.where(
					and(eq(tasks.id, x.id), eq(tasks.revision, x.revision), works(a)),
				)
				.returning();
			ensure(item);
			await tx.insert(updates).values({
				taskId: item.id,
				createdBy,
				status: item.status,
				officeId: item.officeId,
				dueOn: item.dueOn,
				note: x.note,
				evidenceId: x.evidenceId || null,
			});
			return;
		}
		const manage = can(a, "meetings.manage");
		if (x.action === "schedule") {
			await auth(manage);
			validateBody(x.agenda);
			ensure(x.location || x.remoteUrl);
			const { action, existing, ...data } = x;
			const values = {
				...data,
				evidenceId: x.evidenceId || null,
				remoteUrl: x.remoteUrl || null,
				remindAt: x.remindAt || null,
			};
			if (existing) {
				const [before] = await tx
					.select()
					.from(m)
					.where(
						and(
							eq(m.id, existing.id),
							eq(m.revision, existing.revision),
							isNull(m.cancelledAt),
							manage,
						),
					)
					.for("update");
				ensure(before);
				const moved =
					before.kind !== x.kind ||
					before.audience !== x.audience ||
					+before.startsAt !== +x.startsAt ||
					+before.endsAt !== +x.endsAt;
				if (moved) await ensureNoOpenVote(tx, before.id);
				const revision = before.revision + 1;
				const [saved] = await tx
					.update(m)
					.set({
						...values,
						revision,
						termsRevision: moved ? revision : before.termsRevision,
						approvedAt: null,
						approvedBy: null,
						editedBy: createdBy,
					})
					.where(
						and(
							eq(m.id, existing.id),
							eq(m.revision, existing.revision),
							isNull(m.cancelledAt),
							isNull(m.minutes),
							manage,
							sql`not exists(select 1 from ${attendance} where ${attendance.meetingId}=${m.id}) and not exists(select 1 from ${resolutions} where ${resolutions.meetingId}=${m.id})`,
						),
					)
					.returning({ id: m.id });
				ensure(saved);
			} else await tx.insert(m).values({ ...values, createdBy });
			return;
		}
		const approval = x.action === "approve" || x.action === "approveMinutes";
		const condition = and(
			eq(m.id, x.id),
			eq(m.revision, x.revision),
			isNull(m.cancelledAt),
			isNull(m.minutesApprovedAt),
			approval ? can(a, "meetings.approve") : manage,
		);
		const [meeting] = await tx.select().from(m).where(condition).for("update");
		ensure(meeting);
		const meetingId = x.id;
		if (x.action === "approve") {
			ensure(!meeting.approvedAt);
			await tx
				.update(m)
				.set({ approvedAt: new Date(), approvedBy: createdBy })
				.where(condition);
			return;
		}
		if (x.action === "cancel") {
			await ensureNoOpenVote(tx, meetingId);
			await tx
				.update(m)
				.set({ cancelledAt: new Date(), cancelledBy: createdBy })
				.where(condition);
			return;
		}
		ensure(meeting.approvedAt);
		switch (x.action) {
			case "minutes":
				validateBody(x.minutes);
				await tx
					.update(m)
					.set({
						minutes: x.minutes,
						minutesBy: createdBy,
						recordRevision: meeting.recordRevision + 1,
					})
					.where(condition);
				break;
			case "approveMinutes":
				ensure(meeting.minutes && meeting.recordRevision === x.recordRevision);
				await tx
					.update(m)
					.set({ minutesApprovedAt: new Date(), minutesApprovedBy: createdBy })
					.where(condition);
				break;
			case "attend":
				await tx
					.insert(attendance)
					.values({ meetingId, name: x.name, method: x.method, createdBy });
				break;
			case "resolve":
				await tx
					.update(m)
					.set({ recordRevision: meeting.recordRevision + 1 })
					.where(condition);
				await tx.insert(resolutions).values({
					meetingId,
					title: x.title,
					decision: x.decision,
					rationale: x.rationale,
					createdBy,
				});
				break;
			case "conflict":
				await auth(
					sql`exists(select 1 from ${attendance} where ${attendance.meetingId}=${meetingId} and ${attendance.id}=${x.attendanceId})`,
				);
				if (x.resolutionId)
					await auth(
						sql`exists(select 1 from ${resolutions} where ${resolutions.meetingId}=${meetingId} and ${resolutions.id}=${x.resolutionId})`,
					);
				await tx.insert(conflicts).values({
					meetingId,
					attendanceId: x.attendanceId,
					resolutionId: x.resolutionId || null,
					reason: x.reason,
					recused: x.recused,
					createdBy,
				});
				break;
			case "task":
				await auth(manages(a));
				await tx.insert(tasks).values({
					meetingId,
					title: x.title,
					officeId: x.officeId || null,
					dueOn: x.dueOn || null,
					createdBy,
				});
		}
	});
}
