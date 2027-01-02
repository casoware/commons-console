import { and, eq, type SQL, sql } from "drizzle-orm";
import type { db } from "#/db";
import { association } from "#/db/schema";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { PublicError } from "#/lib/public-error";
import { type Actor, can } from "../access/access-sql.server";
import type { LedgerTransaction } from "../accounting/setup.server";

export type Database = typeof db;
export type Tx = LedgerTransaction;
export class VendorError extends PublicError {}
export function ensure(
	value: unknown,
	message = "Access denied or record changed. Refresh and check permissions.",
): asserts value {
	if (!value) throw new VendorError(message);
}
export const author = (a: Actor) => ({
	actorId: a.userId,
	officeId: a.officeId ?? null,
});
export function rights(a: Actor) {
	const view = can(a, "vendors.view");
	const scoped = (...actions: string[]) =>
		sql<boolean>`(${view} and ${sql.join(
			actions.map((k) => can(a, k)),
			sql` and `,
		)})`;
	const records = ["accounting.view", "payables.view"];
	return {
		view,
		edit: scoped("vendors.correct"),
		award: scoped("vendors.approve"),
		private: scoped("vendors.private"),
		changePrivate: scoped("vendors.private", "vendors.correct"),
		// Setting approval limits is a decision about access. Only a person can
		// hold that right, and offices hold the one to see vendors, so it must not
		// ask for both.
		manage: can(a, "access.manage"),
		// A conflict only takes approvals away, so whoever keeps the register may
		// record one. Clearing it is again about access.
		conflict: sql<boolean>`(${view} and (${can(a, "access.manage")} or ${can(a, "vendors.correct")}))`,
		bills: scoped(...records),
		draft: scoped(...records, "payables.draft"),
		// Returning, rejecting and approving. Approving posts the bill, and needs no
		// second right for that.
		review: scoped(...records, "accounting.approve"),
		pay: scoped(...records, "payables.pay", "accounting.post"),
		// An expense that is paid on the spot takes what its three steps take.
		spot: scoped(
			...records,
			"payables.draft",
			"accounting.approve",
			"payables.pay",
			"accounting.post",
		),
		// A contract without a proposal is a proposal and its selection in one.
		contract: scoped("vendors.correct", "vendors.approve"),
		// Undoing a posting is a correction. Neither drafting, paying nor
		// approving allows it.
		correct: scoped(...records, "accounting.correct"),
	};
}
/** The rights somebody lacks to see bills and payments of vendors. */
export async function lacksForBills(
	tx: Pick<LedgerTransaction, "select">,
	a: Actor,
) {
	const [held] = await tx
		.select({
			"vendors.view": can(a, "vendors.view"),
			"payables.view": can(a, "payables.view"),
		})
		.from(association);
	return (["vendors.view", "payables.view"] as const).filter(
		(action) => !held?.[action],
	);
}
export async function lock(tx: Tx, access: SQL<boolean>, refusal?: string) {
	// Serialize duplicate detection, authority changes and credits against payments.
	const [known] = await tx
		.select({ id: association.singleton })
		.from(association)
		.where(and(eq(association.singleton, true), access))
		.for("update");
	ensure(known, refusal);
}
export async function audit(
	tx: Tx,
	a: Actor,
	action: string,
	id: string,
	subject = "vendor",
	metadata: Record<string, unknown> = {},
) {
	await appendAuditEvent(tx, {
		actor: createAuditActor("user", a.userId),
		subject: createAuditSubject(subject, id),
		action: `vendor.${action}`,
		metadata: { officeId: a.officeId ?? null, ...metadata },
	});
}
