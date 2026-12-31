import {
	and,
	asc,
	desc,
	eq,
	gte,
	inArray,
	isNotNull,
	lte,
	type SQL,
	sql,
} from "drizzle-orm";
import { db } from "#/db";
import { association } from "#/db/schema";
import { type Actor, can } from "#/features/access/access-sql.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import {
	fiscalPeriods,
	funds,
	ledgerAccounts,
	postingMappings,
} from "./schema";
import {
	fiscalYearEnd,
	type Purpose,
	purposes,
	type SetupChange,
} from "./setup";

export type LedgerTransaction = Parameters<
	Parameters<typeof db.transaction>[0]
>[0];
export class AccountingError extends Error {}
const stale = "This record changed. Refresh before saving again.";
const denied = "Accounting access is unavailable.";
const fiscal = {
	month: association.fiscalEndMonth,
	day: association.fiscalEndDay,
};
const allowedEdit = (actor: Actor) =>
	sql<boolean>`${can(actor, "accounting.view")} and ${can(actor, "accounting.correct")}`;

export async function readSetup(actor: Actor) {
	const view = can(actor, "accounting.view");
	return db.transaction(
		async (tx) => {
			const [settings] = await tx
				.select({ ...fiscal, editable: allowedEdit(actor) })
				.from(association)
				.where(view);
			if (!settings) throw new AccountingError(denied);
			return {
				settings,
				accounts: await tx
					.select()
					.from(ledgerAccounts)
					.where(view)
					.orderBy(asc(ledgerAccounts.code)),
				funds: await tx
					.select()
					.from(funds)
					.where(view)
					.orderBy(asc(funds.code)),
				mappings: await tx.select().from(postingMappings).where(view),
				periods: await tx
					.select()
					.from(fiscalPeriods)
					.where(view)
					.orderBy(desc(fiscalPeriods.startsOn)),
			};
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}

async function record(
	tx: LedgerTransaction,
	actor: Actor,
	entity: string,
	id: string,
	operation: string,
	metadata: Record<string, unknown>,
) {
	await appendAuditEvent(tx, {
		actor: createAuditActor("user", actor.userId),
		subject: createAuditSubject(entity, id),
		action: `accounting.${entity}.${operation}`,
		outcome: "success",
		metadata: { officeId: actor.officeId ?? null, ...metadata },
	});
}

// The association row serializes setup changes and fiscal settings. Journal
// writers take a shared lock on that same row until their transaction commits.
export async function changeSetup(
	actor: Actor,
	input: SetupChange,
	database: Pick<typeof db, "transaction"> = db,
) {
	const permitted = allowedEdit(actor);
	return database.transaction(async (tx) => {
		const [settings] = await tx
			.select(fiscal)
			.from(association)
			.where(permitted)
			.for("update");
		if (!settings) throw new AccountingError(denied);
		switch (input.operation) {
			case "account":
			case "fund": {
				const table = input.operation === "account" ? ledgerAccounts : funds;
				const {
					rows: [row],
				} = await tx.execute<{ id: string }>(sql`
 insert into ${table} (code,name,kind)
 select ${input.code},${input.name},${input.kind} where ${permitted}
 on conflict (code) do nothing returning id`);
				if (!row)
					throw new AccountingError(
						"Code already in use. Choose another code.",
					);
				await record(tx, actor, input.operation, row.id, "create", {
					kind: input.kind,
					revision: 1,
				});
				return;
			}
			case "edit": {
				const isAccount = input.entity === "account";
				const table = isAccount ? ledgerAccounts : funds;
				if (!input.active) {
					const [mapped] = await tx
						.select({ id: postingMappings.id })
						.from(postingMappings)
						.where(
							and(
								permitted,
								isNotNull(postingMappings.accountId),
								eq(
									isAccount
										? postingMappings.accountId
										: postingMappings.fundId,
									input.id,
								),
							),
						)
						.limit(1);
					if (mapped)
						throw new AccountingError(
							"Clear or replace this record’s mappings before retiring it.",
						);
				}
				const [conflict] = await tx
					.select({ id: table.id })
					.from(table)
					.where(and(permitted, eq(table.code, input.code)));
				if (conflict && conflict.id !== input.id)
					throw new AccountingError(
						"Code already in use. Choose another code.",
					);
				const [row] = await tx
					.update(table)
					.set({
						code: input.code,
						name: input.name,
						active: input.active,
						revision: input.revision + 1,
					})
					.where(
						and(
							permitted,
							eq(table.id, input.id),
							eq(table.revision, input.revision),
						),
					)
					.returning({ id: table.id, revision: table.revision });
				if (!row) throw new AccountingError(stale);
				await record(tx, actor, input.entity, row.id, "edit", {
					revision: row.revision,
					active: input.active,
				});
				return;
			}
			case "map": {
				const [fund] = await tx
					.select()
					.from(funds)
					.where(
						and(permitted, eq(funds.id, input.fundId), eq(funds.active, true)),
					);
				if (!fund) throw new AccountingError("Choose an active fund.");
				if (input.accountId) {
					const [account] = await tx
						.select()
						.from(ledgerAccounts)
						.where(
							and(
								permitted,
								eq(ledgerAccounts.id, input.accountId),
								eq(ledgerAccounts.active, true),
								eq(ledgerAccounts.kind, purposes[input.purpose][1]),
							),
						);
					if (!account)
						throw new AccountingError(
							"Choose an active account of the matching type.",
						);
				}
				const [previous] = await tx
					.select()
					.from(postingMappings)
					.where(
						and(
							permitted,
							eq(postingMappings.fundId, input.fundId),
							eq(postingMappings.purpose, input.purpose),
						),
					);
				if ((previous?.revision ?? 0) !== input.revision)
					throw new AccountingError(stale);
				if ((previous?.accountId ?? null) === input.accountId) return;
				const {
					rows: [row],
				} = await tx.execute<{ id: string }>(sql`
 insert into ${postingMappings} (fund_id,purpose,account_id)
 select ${input.fundId},${input.purpose},${input.accountId} where ${permitted}
 on conflict (fund_id,purpose) do update set account_id=excluded.account_id, revision=posting_mapping.revision+1
 where posting_mapping.revision=${input.revision} and ${permitted} returning id`);
				if (!row) throw new AccountingError(stale);
				await record(tx, actor, "mapping", row.id, "edit", {
					revision: input.revision + 1,
					fundId: input.fundId,
					purpose: input.purpose,
					previousAccountId: previous?.accountId ?? null,
					accountId: input.accountId,
				});
				return;
			}
			case "period": {
				const { month, day } = settings;
				if (!month || !day)
					throw new AccountingError(
						"Confirm the fiscal year end in settings first.",
					);
				const { startsOn, endsOn } = input;
				const yearEnd = fiscalYearEnd(startsOn, month, day);
				if (
					startsOn > endsOn ||
					endsOn > yearEnd ||
					yearEnd.length !== 10 ||
					startsOn.startsWith("0000")
				)
					throw new AccountingError(
						"Choose ordered dates in a single fiscal year.",
					);
				const {
					rows: [row],
				} = await tx.execute<{ id: string }>(sql`
 insert into ${fiscalPeriods} (starts_on,ends_on,year_end)
 select ${startsOn},${endsOn},${yearEnd} where ${permitted} and not exists (
 select 1 from ${fiscalPeriods} where ${fiscalPeriods.startsOn} <= ${endsOn} and ${fiscalPeriods.endsOn} >= ${startsOn}
 ) returning id`);
				if (!row)
					throw new AccountingError("Dates overlap an existing period.");
				await record(tx, actor, "period", row.id, "create", {
					startsOn,
					endsOn,
					yearEnd,
				});
				return;
			}
		}
	});
}

export async function requireOpenPeriod(
	tx: LedgerTransaction,
	permitted: SQL<boolean>,
	accountingDate: string,
) {
	const [access] = await tx
		.select({ id: association.singleton })
		.from(association)
		.where(permitted)
		.for("share");
	if (!access) throw new AccountingError(denied);
	const [period] = await tx
		.select()
		.from(fiscalPeriods)
		.where(
			and(
				permitted,
				lte(fiscalPeriods.startsOn, accountingDate),
				gte(fiscalPeriods.endsOn, accountingDate),
				eq(fiscalPeriods.locked, false),
				sql`not exists(select 1 from financial_close where reopened_at is null and ${accountingDate}::date between starts_on and ends_on)`,
			),
		)
		.for("share");
	if (!period)
		throw new AccountingError(
			"An open period is required for the accounting date.",
		);
	return period;
}

// Call inside the journal transaction with the source action's SQL authorization.
// Store the resolved fund and account IDs on each line, never a mutable mapping.
export async function resolvePostingSetup(
	tx: LedgerTransaction,
	permitted: SQL<boolean>,
	accountingDate: string,
	fundId: string,
	required: readonly Purpose[],
) {
	const period = await requireOpenPeriod(tx, permitted, accountingDate);
	const [fund] = await tx
		.select()
		.from(funds)
		.where(and(permitted, eq(funds.id, fundId), eq(funds.active, true)));
	if (!fund) throw new AccountingError("Choose an active fund.");
	const mapped = await tx
		.select({ purpose: postingMappings.purpose, account: ledgerAccounts })
		.from(postingMappings)
		.innerJoin(ledgerAccounts, eq(postingMappings.accountId, ledgerAccounts.id))
		.where(
			and(
				permitted,
				eq(postingMappings.fundId, fundId),
				eq(ledgerAccounts.active, true),
				inArray(postingMappings.purpose, [...required]),
			),
		);
	const accounts = new Map(mapped.map((row) => [row.purpose, row.account]));
	for (const purpose of required) {
		if (accounts.get(purpose)?.kind !== purposes[purpose][1])
			throw new AccountingError(
				`Map ${purposes[purpose][0]} for this fund before posting.`,
			);
	}
	return { period, fund, accounts };
}
