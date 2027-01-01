import { and, desc, eq, gte, isNotNull, isNull, lte, sql } from "drizzle-orm";
import type { z } from "zod";
import { db } from "#/db";
import { association, documentVersions, fiscalPeriods } from "#/db/schema";
import { type Actor, can, under } from "../access/access-sql.server";
import { fiscalYear, fiscalYearEnd } from "../accounting/fiscal";
import {
	authorize,
	fingerprint,
	lockBilling,
	logChange,
	provenance,
	type Tx,
} from "../billing/context.server";
import { requireBilling } from "../billing/model";
import { visibleVersion } from "../documents/publications.server";
import { plusDays } from "../payments/model";
import { hasHome, today } from "../properties/access.server";
import { rights } from "../vendors/rights.server";
import type { Command, period } from "./model";
import {
	completeSettlement,
	completeStatement,
	reopenStatement,
} from "./reconciliation.server";
import { buildReport } from "./reports.server";
import { closings, reconciliations } from "./schema";
import { packetOf } from "./statements.server";

type Period = z.infer<typeof period>;
const view = (a: Actor) => can(a, "accounting.view");
export const canReadArchive = (a: Actor) =>
	sql<boolean>`${view(a)} and ((${closings.snapshot}->>'privateVendors')::boolean=false or ${rights(a).bills})`;

export async function overview(actor: Actor) {
	return db.transaction(async (tx) => {
		const [access] = await tx
			.select({
				correct: can(actor, "accounting.correct"),
				approve: can(actor, "accounting.approve"),
				publish: can(actor, "accounting.publish"),
				export: can(actor, "accounting.export"),
				today: sql<string>`${today}::text`,
			})
			.from(association)
			.where(view(actor));
		requireBilling(access);
		const history = await tx
			.select({
				id: reconciliations.id,
				bankId: reconciliations.bankId,
				startsOn: reconciliations.startsOn,
				endsOn: reconciliations.endsOn,
				opening: sql<number>`(${reconciliations.statement}->>'opening')::float8`,
				closing: sql<number>`(${reconciliations.statement}->>'closing')::float8`,
				evidenceId: reconciliations.evidenceId,
				importId: reconciliations.importId,
				basis: reconciliations.basis,
				reopenedAt: reconciliations.reopenedAt,
				reason: reconciliations.reason,
				// Whether the person can open the attached statement.
				attached: sql<boolean>`coalesce(${reconciliations.evidenceId} in (select ${documentVersions.id} from ${documentVersions} where ${visibleVersion(actor, "statement")}),false)`,
			})
			.from(reconciliations)
			.where(view(actor))
			.orderBy(desc(reconciliations.endsOn), desc(reconciliations.createdAt));
		const archive = await tx
			.select({
				id: closings.id,
				kind: closings.kind,
				from: closings.startsOn,
				to: closings.endsOn,
				approved: closings.approvedAt,
				published: closings.publishedAt,
				withdrawn: closings.withdrawnAt,
				reopened: closings.reopenedAt,
				reason: closings.reason,
				summary: closings.summary,
				available: canReadArchive(actor),
				kept: sql<boolean>`jsonb_array_length(coalesce(${closings.snapshot}->'statements','[]'))>0`,
			})
			.from(closings)
			.where(view(actor))
			.orderBy(desc(closings.createdAt));
		return { access, history, archive };
	});
}
export async function memberPackets(actor: Actor) {
	return db
		.select({
			id: closings.id,
			kind: closings.kind,
			from: closings.startsOn,
			to: closings.endsOn,
			summary: closings.summary,
		})
		.from(closings)
		.where(
			and(
				hasHome(actor),
				isNotNull(closings.approvedAt),
				isNotNull(closings.publishedAt),
				isNull(closings.withdrawnAt),
				isNull(closings.reopenedAt),
			),
		)
		.orderBy(desc(closings.endsOn));
}
export async function archived(tx: Tx, actor: Actor, id: string) {
	const [record] = await tx
		.select()
		.from(closings)
		.where(and(canReadArchive(actor), eq(closings.id, id)));
	requireBilling(record && fingerprint(record.snapshot) === record.digest);
	return record;
}
async function prepare(tx: Tx, actor: Actor, input: Period) {
	const { kind, endsOn: to } = input;
	const [fiscal] = await tx
		.select({
			month: association.fiscalEndMonth,
			day: association.fiscalEndDay,
			today: sql<string>`${today}::text`,
		})
		.from(association)
		.where(view(actor));
	requireBilling(fiscal && to <= fiscal.today, "Choose a completed period.");
	const [period] = await tx
		.select()
		.from(fiscalPeriods)
		.where(
			and(
				view(actor),
				lte(fiscalPeriods.startsOn, to),
				gte(fiscalPeriods.endsOn, to),
			),
		);
	requireBilling(period, "There is no fiscal year for this date.");
	let from = to.slice(0, 7) + "-01";
	if (kind === "year") {
		requireBilling(
			to === period.yearEnd && to === fiscalYearEnd(to, fiscal),
			"Choose the last day of a fiscal year.",
		);
		from = fiscalYear(to, fiscal).startsOn;
	} else
		requireBilling(
			plusDays(to, 1).endsWith("-01"),
			"Choose the last day of a month.",
		);
	const report = await buildReport(tx, actor, { from, to });
	const snapshot = {
		...report,
		statements: await packetOf(tx, actor, report),
	};
	return { snapshot, digest: fingerprint(snapshot) };
}
export async function previewClose(actor: Actor, input: Period) {
	return db.transaction((tx) => prepare(tx, actor, input), {
		isolationLevel: "repeatable read",
		accessMode: "read only",
	});
}
export async function financialChange(actor: Actor, command: Command) {
	actor = under(
		actor,
		{
			publish: "accounting.publish",
			withdraw: "accounting.publish",
			approve: "accounting.approve",
			reconcile: "accounting.correct",
			settle: "accounting.correct",
			close: "accounting.correct",
			reopen: "accounting.correct",
		}[command.action],
	);
	return db.transaction(async (tx) => {
		const allowed =
			command.action === "publish" || command.action === "withdraw"
				? authorize(actor, "publish")
				: command.action === "approve"
					? authorize(actor, "approve")
					: command.action === "reconcile" || command.action === "settle"
						? authorize(actor, "correct")
						: sql<boolean>`${authorize(actor, "correct")} and ${can(actor, "accounting.approve")}`;
		const { today: day } = await lockBilling(tx, allowed);
		const { id, action } = command;
		if (action === "reconcile") {
			requireBilling(command.statement.endsOn <= day);
			await completeStatement(tx, actor, allowed, command);
			return "Reconciliation saved.";
		}
		if (action === "settle") {
			requireBilling(command.settlement.through <= day);
			await completeSettlement(tx, actor, allowed, command);
			return "Imported history settled.";
		}
		if (action === "reopen" && command.target === "reconciliation") {
			await reopenStatement(tx, actor, allowed, id, command.reason);
			return "Reopened for review.";
		}
		if (action === "close") {
			const [prior] = await tx
				.select()
				.from(closings)
				.where(and(allowed, eq(closings.id, id)));
			if (prior) {
				requireBilling(prior.digest === command.digest);
				return "Period already closed.";
			}
			const { snapshot, digest } = await prepare(tx, actor, command.period);
			requireBilling(
				command.digest === digest,
				"The financial packet changed. Review the latest version.",
			);
			const [existing] = await tx
				.select()
				.from(closings)
				.where(
					and(
						allowed,
						eq(closings.kind, command.period.kind),
						eq(closings.endsOn, snapshot.filters.to),
						isNull(closings.reopenedAt),
					),
				);
			requireBilling(!existing, "This period is already closed.");
			await tx.insert(closings).values({
				...provenance(actor),
				id,
				kind: command.period.kind,
				startsOn: snapshot.filters.from,
				endsOn: snapshot.filters.to,
				digest,
				snapshot,
				summary: snapshot.totals,
			});
		} else {
			const [row] = await tx
				.select()
				.from(closings)
				.where(and(allowed, eq(closings.id, id), isNull(closings.reopenedAt)))
				.for("update");
			requireBilling(row);
			const now = new Date();
			if (action === "approve")
				requireBilling(!row.approvedAt && !row.withdrawnAt);
			if (action === "publish")
				requireBilling(row.approvedAt && !row.publishedAt && !row.withdrawnAt);
			if (action === "withdraw")
				requireBilling(row.publishedAt && !row.withdrawnAt);
			const patch =
				action === "reopen"
					? {
							reopenedAt: now,
							reopenedBy: actor.userId,
							reason: command.reason,
						}
					: action === "approve"
						? { approvedAt: now, approvedBy: actor.userId }
						: action === "publish"
							? { publishedAt: now, publishedBy: actor.userId }
							: { withdrawnAt: now };
			const changed = await tx
				.update(closings)
				.set(patch)
				.where(and(allowed, eq(closings.id, id), isNull(closings.reopenedAt)));
			requireBilling(changed.rowCount);
		}
		await logChange(tx, actor, "period", id, action);
		return "Period history updated.";
	});
}
