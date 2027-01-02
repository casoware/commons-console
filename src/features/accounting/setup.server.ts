import {
	and,
	asc,
	desc,
	eq,
	inArray,
	isNotNull,
	type SQL,
	sql,
} from "drizzle-orm";
import { db } from "#/db";
import { association } from "#/db/schema";
import { type Actor, can, under } from "#/features/access/access-sql.server";
import { needsRight } from "#/features/access/rights";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { PublicError } from "#/lib/public-error";
import { bankAccounts } from "./finance-schema";
import { endBefore, type Range } from "./fiscal";
import { currentYears, dropUnusedYears, ensureYears } from "./fiscal.server";
import { postingPurposes } from "./posting";
import {
	fiscalPeriods,
	funds,
	ledgerAccounts,
	postingMappings,
} from "./schema";
import { type Purpose, purposes, type SetupChange } from "./setup";

export type LedgerTransaction = Parameters<
	Parameters<typeof db.transaction>[0]
>[0];
export class AccountingError extends PublicError {}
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
			if (!settings) throw new AccountingError(needsRight("accounting.view"));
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

type Entity = "account" | "fund";
type Labels = { code: string; name: string };
const tableOf = (entity: Entity) =>
	entity === "account" ? ledgerAccounts : funds;
const taken = (code: string) =>
	`The code ${code} is in use already. Choose another one.`;

async function add(
	tx: LedgerTransaction,
	actor: Actor,
	permitted: SQL<boolean>,
	entity: Entity,
	input: Labels & { kind: string },
) {
	const {
		rows: [row],
	} = await tx.execute<{ id: string }>(sql`
 insert into ${tableOf(entity)} (code,name,kind)
 select ${input.code},${input.name},${input.kind} where ${permitted}
 on conflict (code) do nothing returning id`);
	if (!row) throw new AccountingError(taken(input.code));
	await record(tx, actor, entity, row.id, "create", {
		kind: input.kind,
		revision: 1,
	});
	return row.id;
}

async function edit(
	tx: LedgerTransaction,
	actor: Actor,
	permitted: SQL<boolean>,
	entity: Entity,
	input: Labels & { id: string; revision: number; active: boolean },
) {
	const table = tableOf(entity);
	if (!input.active) {
		const [mapped] = await tx
			.select({ id: postingMappings.id })
			.from(postingMappings)
			.where(
				and(
					permitted,
					isNotNull(postingMappings.accountId),
					inArray(postingMappings.purpose, postingPurposes),
					eq(
						entity === "account"
							? postingMappings.accountId
							: postingMappings.fundId,
						input.id,
					),
				),
			)
			.limit(1);
		if (mapped)
			throw new AccountingError(
				`Automatic posting uses ${input.code} · ${input.name}. Choose another account there first.`,
			);
	}
	const [conflict] = await tx
		.select({ id: table.id })
		.from(table)
		.where(and(permitted, eq(table.code, input.code)));
	if (conflict && conflict.id !== input.id)
		throw new AccountingError(taken(input.code));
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
	await record(tx, actor, entity, row.id, "edit", {
		revision: row.revision,
		active: input.active,
	});
}

/** Gives an account of the books a register, because it is at the bank. */
export async function addBank(
	tx: LedgerTransaction,
	actor: Actor,
	permitted: SQL<boolean>,
	input: {
		accountId: string;
		kind: "checking" | "savings";
		zeroOpeningOn?: string;
		institution?: string | null;
		lastDigits?: string | null;
	},
) {
	const {
		rows: [bank],
	} = await tx.execute<{ id: string }>(sql`
 insert into ${bankAccounts} (account_id,kind,zero_opening_on,institution,last_digits,actor_id,office_id)
 select id,${input.kind},${input.zeroOpeningOn ?? null},${input.institution ?? null},${input.lastDigits ?? null},${actor.userId},${actor.officeId ?? null}
 from ${ledgerAccounts} where ${permitted} and id=${input.accountId} and kind='asset' and active
 on conflict do nothing returning id`);
	if (!bank)
		throw new AccountingError("Select an active asset without a register.");
	await record(tx, actor, "bank", bank.id, "create", {
		accountId: input.accountId,
		zeroOpeningOn: input.zeroOpeningOn ?? null,
	});
}

async function chart(
	tx: LedgerTransaction,
	actor: Actor,
	permitted: SQL<boolean>,
	input: Extract<SetupChange, { operation: "chart" }>,
) {
	for (const [entity, rows] of [
		["account", input.accounts],
		["fund", input.funds],
	] as const) {
		const table = tableOf(entity);
		const codes = rows.map((row) => row.code);
		const twice = codes.find((code, index) => codes.indexOf(code) !== index);
		if (twice)
			throw new AccountingError(`Two rows have the code ${twice}. Change one.`);
		// Two rows can trade their codes, so the old ones go first.
		const kept = rows.flatMap((row) => row.record?.id ?? []);
		if (kept.length)
			await tx
				.update(table)
				.set({ code: sql`'~'||${table.id}` })
				.where(and(permitted, inArray(table.id, kept)));
		for (const { record: known, ...row } of rows) {
			const id = known
				? known.id
				: await add(tx, actor, permitted, entity, row);
			if (known) await edit(tx, actor, permitted, entity, { ...row, ...known });
			if ("bank" in row && row.bank)
				await addBank(tx, actor, permitted, { accountId: id, kind: row.bank });
		}
	}
}

async function map(
	tx: LedgerTransaction,
	actor: Actor,
	permitted: SQL<boolean>,
	input: Extract<SetupChange, { operation: "map" }>["maps"][number],
) {
	const [fund] = await tx
		.select()
		.from(funds)
		.where(and(permitted, eq(funds.id, input.fundId), eq(funds.active, true)));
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
		// What is owed or on its way is not at the bank yet.
		const [bank] = await tx
			.select({ id: bankAccounts.id })
			.from(bankAccounts)
			.where(and(permitted, eq(bankAccounts.accountId, input.accountId)));
		if (bank && input.purpose !== "cash")
			throw new AccountingError(
				"This is a bank account. Choose the account that holds the amount until it is there.",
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
}

// The association row serializes setup changes and fiscal settings. Journal
// writers take a shared lock on that same row until their transaction commits.
export async function changeSetup(
	actor: Actor,
	input: SetupChange,
	database: Pick<typeof db, "transaction"> = db,
) {
	actor = under(actor, "accounting.correct");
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
			case "fund":
				await add(tx, actor, permitted, input.operation, input);
				return;
			case "edit":
				return edit(tx, actor, permitted, input.entity, input);
			case "chart":
				return chart(tx, actor, permitted, input);
			case "map":
				for (const one of input.maps) await map(tx, actor, permitted, one);
				return;
			case "fiscal": {
				const { month, day } = endBefore(input.startMonth);
				if (settings.month === month && settings.day === day) return;
				await tx
					.update(association)
					.set({ fiscalEndMonth: month, fiscalEndDay: day })
					.where(permitted);
				await dropUnusedYears(tx);
				await currentYears(tx);
				await record(tx, actor, "fiscal-year", "start", "edit", {
					startMonth: input.startMonth,
				});
				return;
			}
		}
	});
}

// The open period of each date. A year that is not there yet is added. One that
// is closed stays closed.
export async function requireOpenPeriods(
	tx: LedgerTransaction,
	permitted: SQL<boolean>,
	dates: string[],
) {
	const [access] = await tx
		.select({ id: association.singleton })
		.from(association)
		.where(permitted)
		.for("share");
	if (!access) throw new AccountingError(denied);
	const wanted = [...new Set(dates)];
	const open = async () => {
		const rows = await tx
			.select({ date: sql<string>`posted.day::text`, period: fiscalPeriods })
			.from(fiscalPeriods)
			.innerJoin(
				sql`unnest(${sql.param(wanted)}::date[]) posted(day)`,
				sql`posted.day between ${fiscalPeriods.startsOn} and ${fiscalPeriods.endsOn}`,
			)
			.where(
				and(
					permitted,
					eq(fiscalPeriods.locked, false),
					sql`not exists(select 1 from financial_close where reopened_at is null and posted.day between starts_on and ends_on)`,
				),
			)
			.for("share", { of: fiscalPeriods });
		return new Map(rows.map((row) => [row.date, row.period]));
	};
	let periods = await open();
	if (periods.size !== wanted.length) {
		await ensureYears(tx, wanted);
		periods = await open();
	}
	const closed = wanted.find((date) => !periods.has(date));
	if (closed)
		throw new AccountingError(
			`The books are closed for ${closed}. Choose a later date, or reopen the period first.`,
		);
	return periods;
}

/** The days that take no entry, because their period is locked or closed. */
export async function closedRanges(
	tx: Pick<LedgerTransaction, "execute">,
	permitted: SQL<boolean>,
) {
	const { rows } = await tx.execute<Range>(sql`
 select starts_on::text as "startsOn",ends_on::text as "endsOn" from fiscal_period where locked and ${permitted}
 union select starts_on::text,ends_on::text from financial_close where reopened_at is null and ${permitted}`);
	return rows;
}

// The fund and the mapped accounts that each fund needs.
export async function resolvePostingSetups(
	tx: LedgerTransaction,
	permitted: SQL<boolean>,
	required: Map<string, Set<Purpose>>,
) {
	const ids = [...required.keys()];
	const rows = await tx
		.select()
		.from(funds)
		.where(and(permitted, inArray(funds.id, ids), eq(funds.active, true)));
	if (rows.length !== ids.length)
		throw new AccountingError("Choose an active fund.");
	const mapped = [...required.values()].some((purposes) => purposes.size)
		? await tx
				.select({
					fundId: postingMappings.fundId,
					purpose: postingMappings.purpose,
					account: ledgerAccounts,
				})
				.from(postingMappings)
				.innerJoin(
					ledgerAccounts,
					eq(postingMappings.accountId, ledgerAccounts.id),
				)
				.where(
					and(
						permitted,
						inArray(postingMappings.fundId, ids),
						eq(ledgerAccounts.active, true),
					),
				)
		: [];
	return new Map(
		rows.map((fund) => {
			const accounts = new Map(
				mapped
					.filter((row) => row.fundId === fund.id)
					.map((row) => [row.purpose, row.account]),
			);
			for (const purpose of required.get(fund.id) ?? [])
				if (accounts.get(purpose)?.kind !== purposes[purpose][1])
					throw new AccountingError(
						`Choose the account for “${purposes[purpose][0]}” of this fund first, in Accounting under Automatic posting.`,
					);
			return [fund.id, { fund, accounts }];
		}),
	);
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
	const periods = await requireOpenPeriods(tx, permitted, [accountingDate]);
	const setup = (
		await resolvePostingSetups(
			tx,
			permitted,
			new Map([[fundId, new Set(required)]]),
		)
	).get(fundId);
	const period = periods.get(accountingDate);
	if (!setup || !period) throw new AccountingError(denied);
	return { period, ...setup };
}
