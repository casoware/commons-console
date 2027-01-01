import { type SQLWrapper, sql } from "drizzle-orm";
import {
	accessGrants as grants,
	invoices,
	journalEntries,
	propertyRecords,
	proxies,
	reconciliations,
	workItems,
	workUpdates,
} from "#/db/schema";
import {
	type Actor,
	assigned,
	can,
	verified,
} from "#/features/access/access-sql.server";
import { contactEvidence } from "../correspondence/links.server";
import type { EvidenceKind } from "./input";

type File = { id: SQLWrapper; createdBy: SQLWrapper };
type Rule = {
	// Actions that let a person add evidence to such a record.
	add: string[];
	// A grant for one property is enough to add evidence to it.
	scoped?: true;
	// The record that refers to a version, and the right to see that record.
	record: (
		version: SQLWrapper,
		actor: Actor,
	) => { from: SQLWrapper; see: SQLWrapper };
};
const rules: Record<Exclude<EvidenceKind, "recovery">, Rule> = {
	property: {
		add: ["properties.correct"],
		scoped: true,
		record: (version, actor) => ({
			from: sql`${propertyRecords} where ${propertyRecords.documentVersionId}=${version}`,
			see: can(actor, "properties.view", {
				propertyId: sql`${propertyRecords.propertyId}::text`,
			}),
		}),
	},
	journal: {
		add: ["accounting.post", "accounting.correct"],
		record: (version, actor) => ({
			from: sql`${journalEntries} where ${journalEntries.evidenceVersionId}=${version}`,
			see: can(actor, "accounting.view"),
		}),
	},
	// The bank's own statement. It opens like the other original statements, which
	// takes more than reading the reconciliation.
	statement: {
		add: ["accounting.correct"],
		record: (version, actor) => ({
			from: sql`${reconciliations} where ${reconciliations.evidenceId}=${version}`,
			see: sql`(${can(actor, "accounting.view")} and ${can(actor, "accounting.export")})`,
		}),
	},
	// Staff only. Residents see their invoice, and its attachment is not on it.
	invoice: {
		add: ["accounting.post"],
		record: (version, actor) => ({
			from: sql`${invoices} where ${invoices.attachmentId}=${version}`,
			see: can(actor, "accounting.view"),
		}),
	},
	proxy: {
		add: ["voting.register"],
		record: (version, actor) => ({
			from: sql`${proxies} where ${proxies.evidenceId}=${version}`,
			see: can(actor, "voting.register"),
		}),
	},
	contact: {
		add: ["correspondence.manage"],
		record: (version, actor) => contactEvidence(actor, version),
	},
	task: {
		add: ["checklists.manage", "checklists.work"],
		record: (version, actor) => ({
			from: sql`${workUpdates} join ${workItems} on ${workItems.id}=${workUpdates.taskId} where ${workUpdates.evidenceId}=${version}`,
			see: sql`(${can(actor, "checklists.manage")} or (${can(actor, "checklists.work")} and ${workItems.officeId}=${actor.officeId ?? null}::uuid))`,
		}),
	},
};

// The custodian's authority is personal, as in account recovery itself.
const custodian = (actor: Actor) =>
	sql<boolean>`(${!actor.officeId} and ${can(actor, "account.recover")})`;
export function canAddEvidence(actor: Actor, kind: EvidenceKind) {
	if (kind === "recovery") return custodian(actor);
	const { add, scoped } = rules[kind];
	return sql<boolean>`(${verified(actor)} and exists(select 1 from ${grants} where ${assigned(actor)} and ${grants.mailboxId} is null
 and ${grants.action} in (${sql.join(
		add.map((action) => sql`${action}`),
		sql`,`,
 )}) ${scoped ? sql`` : sql`and ${grants.propertyId} is null`}))`;
}
// A file its author added and has not attached yet.
export function unattached(actor: Actor, kind: EvidenceKind, file: File) {
	const own = sql`${file.createdBy}=${actor.userId} and ${canAddEvidence(actor, kind)}`;
	if (kind === "recovery") return sql<boolean>`(${own})`;
	const { from } = rules[kind].record(file.id, actor);
	return sql<boolean>`(${own} and not exists(select 1 from ${from}))`;
}
export function evidenceReadable(actor: Actor, kind: EvidenceKind, file: File) {
	if (kind === "recovery") return custodian(actor);
	const { from, see } = rules[kind].record(file.id, actor);
	return sql<boolean>`(exists(select 1 from ${from} and ${see})
 or ${unattached(actor, kind, file)})`;
}
