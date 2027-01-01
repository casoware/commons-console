import { type SQLWrapper, sql } from "drizzle-orm";
import {
	accessGrants as grants,
	invoices,
	journalEntries,
	matterEntries,
	matterFiles,
	propertyRecords,
	proxies,
	reconciliations,
	documentVersions as versions,
	voteCertificates,
	workItems,
	workUpdates,
} from "#/db/schema";
import {
	type Actor,
	assigned,
	can,
	reaches,
	under,
	verified,
} from "#/features/access/access-sql.server";
import { contactEvidence } from "../correspondence/links.server";
import { readable, writesAny } from "../matters/access.server";
import type { EvidenceKind } from "./input";

type File = { id: SQLWrapper; createdBy: SQLWrapper };
// The records that refer to a file, and the right to see one of them.
export type EvidenceRecord = {
	file: SQLWrapper;
	from: SQLWrapper;
	current?: SQLWrapper;
	see: SQLWrapper;
};
type Rule = {
	// Actions that let a person add evidence to such a record.
	add: string[];
	// A grant for one property is enough to add evidence to it.
	scoped?: true;
	// People who may add evidence without such a grant.
	also?: (actor: Actor) => SQLWrapper;
	record: (actor: Actor) => EvidenceRecord;
};
const rules: Record<Exclude<EvidenceKind, "recovery">, Rule> = {
	property: {
		add: ["properties.correct"],
		scoped: true,
		record: (actor) => ({
			file: propertyRecords.documentVersionId,
			from: sql`${propertyRecords}`,
			see: can(actor, "properties.view", {
				propertyId: sql`${propertyRecords.propertyId}::text`,
			}),
		}),
	},
	journal: {
		add: ["accounting.post", "accounting.correct"],
		record: (actor) => ({
			file: journalEntries.evidenceVersionId,
			from: sql`${journalEntries}`,
			see: can(actor, "accounting.view"),
		}),
	},
	// The bank's own statement. It opens like the other original statements, which
	// takes more than reading the reconciliation.
	statement: {
		add: ["accounting.correct"],
		record: (actor) => ({
			file: reconciliations.evidenceId,
			from: sql`${reconciliations}`,
			see: sql`(${can(actor, "accounting.view")} and ${can(actor, "accounting.export")})`,
		}),
	},
	// Staff only. Residents see their invoice, and its attachment is not on it.
	invoice: {
		add: ["accounting.post"],
		record: (actor) => ({
			file: invoices.attachmentId,
			from: sql`${invoices}`,
			see: can(actor, "accounting.view"),
		}),
	},
	proxy: {
		add: ["voting.register"],
		record: (actor) => ({
			file: proxies.evidenceId,
			from: sql`${proxies}`,
			see: can(actor, "voting.register"),
		}),
	},
	contact: {
		add: ["correspondence.manage"],
		record: contactEvidence,
	},
	task: {
		add: ["checklists.manage", "checklists.work"],
		record: (actor) => ({
			from: sql`${workUpdates} join ${workItems} on ${workItems.id}=${workUpdates.taskId}`,
			file: workUpdates.evidenceId,
			see: sql`((${can(actor, "checklists.manage")} or ${reaches(actor, "checklists.work", workItems.officeId)})
 and (${workItems.matterId} is null or ${readable(actor, workItems.matterId)}))`,
		}),
	},
	matter: {
		add: ["matters.manage"],
		also: writesAny,
		record: (actor) => ({
			from: sql`${matterFiles} join ${matterEntries} on ${matterEntries.id}=${matterFiles.entryId}`,
			file: matterFiles.versionId,
			see: readable(actor, matterEntries.matterId),
		}),
	},
	certificate: {
		add: ["voting.count"],
		record: (actor) => ({
			file: voteCertificates.evidenceId,
			from: sql`${voteCertificates}`,
			see: sql`(${can(actor, "voting.count")} or ${can(actor, "voting.certify")})`,
		}),
	},
};

// The custodian's authority is personal, as in account recovery itself.
const custodian = (actor: Actor) =>
	sql<boolean>`(${!actor.officeId} and ${can(actor, "account.recover")})`;
export function canAddEvidence(actor: Actor, kind: EvidenceKind) {
	if (kind === "recovery") return custodian(actor);
	const { add, scoped, also } = rules[kind];
	return sql<boolean>`(${verified(actor)} and (${also ? also(actor) : sql`false`} or exists(select 1 from ${grants} where ${assigned(actor)} and ${grants.mailboxId} is null
 and ${grants.action} in (${sql.join(
		add.map((action) => sql`${action}`),
		sql`,`,
 )}) ${scoped ? sql`` : sql`and ${grants.propertyId} is null`})))`;
}
// The same person, recorded under the office that lets them add such evidence.
export const addingEvidence = (actor: Actor, kind: EvidenceKind) =>
	kind === "recovery" ? actor : under(actor, rules[kind].add);
// A file its author added and has not attached yet.
export function unattached(actor: Actor, kind: EvidenceKind, file: File) {
	if (kind === "recovery")
		return sql<boolean>`(${file.createdBy}=${actor.userId} and ${custodian(actor)})`;
	const r = rules[kind].record(actor);
	return sql<boolean>`(${canAddEvidence(actor, kind)} and ${file.id} in (select own.id from ${versions} own where own.created_by=${actor.userId}
 and not exists(select 1 from ${r.from} where ${r.file}=own.id ${r.current ? sql`and ${r.current}` : sql``})))`;
}
// Asks for the files on records the person can see, not for the records of each
// file. The database then checks each right once and not again for every file.
export function evidenceReadable(actor: Actor, kind: EvidenceKind, file: File) {
	if (kind === "recovery") return custodian(actor);
	const r = rules[kind].record(actor);
	return sql<boolean>`(${file.id} in (select ${r.file} from ${r.from} where ${r.file} is not null ${r.current ? sql`and ${r.current}` : sql``} and ${r.see})
 or ${unattached(actor, kind, file)})`;
}
