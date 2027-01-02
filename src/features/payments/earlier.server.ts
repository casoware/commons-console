// Brings imported balances under the late charge rule, as somebody decided in a
// sheet. An operator runs it once after an import, with a script. It has no
// screen and no route.
import { and, desc, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import type { db } from "#/db";
import { association, user } from "#/db/schema";
import { PublicError } from "#/lib/public-error";
import { formatAmount } from "../accounting/journal";
import { type Poster, permittedFor } from "../accounting/poster.server";
import {
	authorize,
	balances,
	lockBilling,
	logChange,
	provenance,
	type Tx,
} from "../billing/context.server";
import { voidInvoice } from "../billing/invoices.server";
import { itemCents, requireBilling, total } from "../billing/model";
import { allocations, invoices, receipts } from "../billing/schema";
import { key } from "../migration/cells";
import { archiveRecords as archive } from "../migration/schema";
import { today as todayNow } from "../properties/access.server";
import { recordOf } from "../references/references.server";
import { recordReferences } from "../references/schema";
import { roll } from "./collections.server";
import {
	type Decision,
	looksLate,
	looksLegal,
	monthIn,
	type SheetRow,
	shareOut,
} from "./earlier";
import { paidByDay, putLateCharge } from "./late.server";
import { lateCycles, openOn, penalty } from "./model";
import { collectionRules, collectionEvents as events } from "./schema";

type Database = Pick<typeof db, "transaction">;
type Bill = Awaited<ReturnType<typeof balances>>[number];
/** The person in whose name it is recorded. SQL checks their rights each time. */
export type Operator = { via: "schedule"; userId: string };

export async function operatorFor(database: Database, email: string) {
	return database.transaction(async (tx): Promise<Operator> => {
		const [found] = await tx
			.select({ id: user.id })
			.from(user)
			.where(eq(user.email, email.trim().toLowerCase()));
		requireBilling(found, "No account has that email address.");
		const actor: Operator = { via: "schedule", userId: found.id };
		const [allowed] = await tx
			.select({ ok: mayConvert(actor) })
			.from(association);
		requireBilling(
			allowed?.ok,
			"This account needs the rights to view, post, correct and approve in Accounting.",
		);
		return actor;
	});
}
const mayConvert = (actor: Poster) =>
	sql<boolean>`(${authorize(actor, "post")} and ${authorize(actor, "correct")} and ${authorize(actor, "approve")})`;

const homeBills = (tx: Tx, allowed: SQL<boolean>, propertyId: string) =>
	balances(
		tx,
		sql<boolean>`(${allowed} and ${invoices.propertyId}=${propertyId} and ${invoices.entryId} is not null)`,
	);
async function namesOf(tx: Tx, ids: string[]) {
	const rows = ids.length
		? await tx
				.select()
				.from(recordReferences)
				.where(inArray(recordReferences.recordId, ids))
		: [];
	const names = new Map(rows.map((row) => [row.recordId, row.reference]));
	return (id: string) => names.get(id) ?? "";
}
/** The income accounts of every late charge rule there has been. */
async function lateAccounts(tx: Tx, allowed: SQL<boolean>) {
	const rows = await tx
		.select({ rule: collectionRules.rule })
		.from(collectionRules)
		.where(allowed)
		.orderBy(desc(collectionRules.revision));
	return new Set(rows.flatMap((row) => row.rule?.accountId ?? []));
}
/** What the ledger holds for each account, and for each home and payer in it. */
async function ledger(tx: Tx, allowed: SQL<boolean>) {
	const { rows } = await tx.execute<{
		key: string;
		control: boolean;
		cents: string;
	}>(
		sql`select concat_ws('/',l.fund_id,l.account_id,l.property_id,l.payer_id) as key, bool_or(l.purpose='receivables') as control,
 sum(case l.side when 'debit' then l.cents else -l.cents end)::text as cents from journal_line l where ${allowed} group by 1`,
	);
	return new Map(
		rows.map((row) => [
			row.key,
			{ control: !!row.control, cents: Number(row.cents) },
		]),
	);
}

/**
 * The sheet to complete: the homes with an open imported balance, what makes it
 * up, and what is known about where each late fee belongs. It changes nothing.
 */
export async function exportEarlier(
	actor: Poster,
	database: Database,
): Promise<SheetRow[]> {
	return database.transaction(
		async (tx) => {
			const allowed = authorize(actor, "view");
			const [settings] = await tx
				.select({ today: sql<string>`${todayNow}::text` })
				.from(association)
				.where(allowed);
			requireBilling(settings);
			const { today } = settings;
			const bills = (
				await balances(
					tx,
					sql<boolean>`(${allowed} and ${invoices.imported} and ${invoices.propertyId} is not null and ${invoices.entryId} is not null and ${invoices.voidEntryId} is null)`,
				)
			).sort(
				(a, b) => a.issueDate.localeCompare(b.issueDate) || a.number - b.number,
			);
			const fees = await lateAccounts(tx, allowed);
			const paidOn = await paidByDay(tx, allowed);
			const rolled = new Map(
				(await roll(tx, allowed, today)).list.map((row) => [row.id, row]),
			);
			const records = await tx
				.select({
					invoiceId: archive.invoiceId,
					propertyId: archive.propertyId,
					external: archive.external,
					group: archive.groupKey,
				})
				.from(archive)
				.where(
					and(
						allowed,
						eq(archive.category, "invoice"),
						isNull(archive.undoneAt),
					),
				);
			const { rows: about } = await tx.execute<{
				property: string;
				reference: string;
			}>(
				sql`select distinct x.property_id::text as property, named.reference from matter_subject x join record_reference named on named.record_id=x.matter_id::text
 where x.property_id is not null and x.removed_at is null and ${permittedFor(actor, "matters.view")} order by 2`,
			);
			const homes = new Map<string, Bill[]>();
			for (const bill of bills)
				if (bill.propertyId)
					homes.set(bill.propertyId, [
						...(homes.get(bill.propertyId) ?? []),
						bill,
					]);
			const name = await namesOf(tx, [
				...homes.keys(),
				...bills.map((bill) => bill.id),
			]);
			const blank: SheetRow = {
				type: "",
				home: "",
				invoice: "",
				line: "",
				month: "",
				into: "",
				rule: "",
				hold: "",
				amount: "",
				open: "",
				issued: "",
				due: "",
				description: "",
				note: "",
			};
			const money = (cents: number) => (cents / 100).toFixed(2);
			const sheet: SheetRow[] = [];
			for (const [property, all] of homes) {
				if (!all.some((bill) => bill.remaining)) continue;
				const home = name(property);
				// One that is paid stays as it is, unless its month is still running.
				const charged = all.filter((bill) => looksLate(bill.items, fees));
				const late = charged.filter(
					(bill) =>
						bill.remaining ||
						bill.items.some(
							(item) => monthIn(item.description) >= today.slice(0, 7),
						),
				);
				// What the earlier system charged for. A sum without a month says only
				// the year.
				const covered = new Set(
					charged.flatMap((bill) =>
						bill.items.map(
							(item) => monthIn(item.description) || bill.issueDate.slice(0, 4),
						),
					),
				);
				const dues = all.filter(
					(bill) => !looksLate(bill.items, fees) && !looksLegal(bill.items),
				);
				const described = (bill: Bill) => ({
					...blank,
					home,
					invoice: name(bill.id),
					amount: money(bill.billedCents),
					open: money(bill.remaining),
					issued: bill.issueDate,
					due: bill.installments.map((part) => part.dueOn).join(" "),
					description: bill.items.map((item) => item.description).join(", "),
				});
				const named = new Set<string>();
				const lines = late.flatMap((bill) =>
					bill.items.map((item, index): SheetRow => {
						const month = monthIn(item.description);
						const wanted = item.belongs && key(item.belongs);
						const linked = records.find(
							(row) =>
								wanted &&
								row.propertyId === property &&
								row.invoiceId !== bill.id &&
								[row.group, row.external].some(
									(value) => value && key(value) === wanted,
								),
						)?.invoiceId;
						// Unpaid when that month began, or due in it.
						const unpaid = dues.filter(
							(one) =>
								month &&
								one.payerId === bill.payerId &&
								one.fundId === bill.fundId &&
								one.installments.some(
									(part) =>
										part.dueOn.slice(0, 7) <= month &&
										openOn(
											{ ...part, paid: paidOn(one.id, part.position) },
											`${month}-01`,
										) > 0,
								),
						);
						const choice = linked
							? dues.filter((one) => one.id === linked)
							: unpaid;
						for (const one of choice) named.add(one.id);
						return {
							...described(bill),
							type: "fee",
							line: String(index + 1),
							month,
							into: choice.length === 1 ? name(choice[0].id) : "",
							amount: money(itemCents(item)),
							description: item.description,
							note:
								choice.length > 1
									? `Choose: ${choice.map((one) => name(one.id)).join(" ")}`
									: "",
						};
					}),
				);
				sheet.push({
					...blank,
					type: "home",
					home,
					open: money(total(all.map((bill) => bill.remaining))),
					note: about
						.filter((row) => row.property === property)
						.map((row) => row.reference)
						.join(" "),
				});
				for (const bill of all) {
					const assessment = dues.includes(bill);
					if (late.includes(bill) || !(bill.remaining || named.has(bill.id)))
						continue;
					const state = rolled.get(bill.id);
					const rule = state?.selected?.rule;
					const since =
						assessment && rule?.accountId
							? [
									...new Set(
										bill.installments.flatMap((part) =>
											lateCycles(
												{ ...part, paid: paidOn(bill.id, part.position) },
												rule,
												today,
											).flatMap(({ day }) => {
												const month = day.slice(0, 7);
												return covered.has(month) ||
													covered.has(month.slice(0, 4))
													? []
													: [month];
											}),
										),
									),
								].sort()
							: [];
					sheet.push({
						...described(bill),
						type: assessment ? "assessment" : "other",
						note: [
							state?.excluded &&
								state.excluded !== "Historical balance" &&
								`On hold: ${state.excluded}`,
							since.length && `Late without a late fee in: ${since.join(" ")}`,
						]
							.filter(Boolean)
							.join(". "),
					});
				}
				sheet.push(...lines);
			}
			return sheet;
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}

export type HomeResult = {
	home: string;
	state: "changed" | "held" | "unchanged" | "done";
	before: number;
	after: number;
	invoices: number;
	carried: number;
	carriedCents: number;
	caughtUp: number;
	caughtUpCents: number;
	merged: number;
	// The next day the rule charges, if nothing is paid.
	next: string | null;
	notes: string[];
};
/** Ends a rehearsal. Everything ran, and nothing of it stays. */
class Rehearsed extends Error {
	constructor(readonly result: HomeResult) {
		super("Rehearsed");
	}
}
type Plan = { reference: string; propertyId: string; rows: Decision[] };

/** Finds the records that the sheet names. Nothing here depends on its amounts. */
async function plansOf(tx: Tx, allowed: SQL<boolean>, decisions: Decision[]) {
	const problems: string[] = [];
	const ids = new Map<string, string>();
	const wanted = decisions.flatMap((row) =>
		row.type === "other"
			? []
			: [row.home, row.invoice, row.type === "fee" ? row.into : ""],
	);
	for (const reference of new Set(wanted.filter(Boolean)))
		ids.set(reference, await recordOf(tx, reference, "HOME", "INV"));
	const found = new Map(
		(
			await tx
				.select({ id: invoices.id, propertyId: invoices.propertyId })
				.from(invoices)
				.where(and(allowed, inArray(invoices.id, [...ids.values()])))
		).map((row) => [row.id, row.propertyId]),
	);
	const known = new Set(
		(
			await tx.execute<{ id: string }>(
				sql`select id::text as id from property where ${allowed}`,
			)
		).rows.map((row) => row.id),
	);
	const plans = new Map<string, Plan>();
	const planOf = (propertyId: string, reference = "") => {
		const plan = plans.get(propertyId) ?? { reference, propertyId, rows: [] };
		plans.set(propertyId, plan);
		return plan;
	};
	for (const row of decisions) {
		if (row.type === "other") continue;
		const home = ids.get(row.home) ?? "";
		if (row.home && !known.has(home)) {
			problems.push(`Row ${row.at}: there is no home ${row.home}.`);
			continue;
		}
		if (row.type === "home") {
			const plan = planOf(home, row.home);
			plan.reference = row.home;
			plan.rows.push(row);
			continue;
		}
		const property = found.get(ids.get(row.invoice) ?? "");
		const into = row.type === "fee" && row.into;
		if (!property || (into && !found.has(ids.get(into) ?? "")))
			problems.push(
				`Row ${row.at}: there is no invoice ${property ? into : row.invoice} of a home here.`,
			);
		else if (home && home !== property)
			problems.push(
				`Row ${row.at}: ${row.invoice} does not belong to ${row.home}.`,
			);
		else planOf(property).rows.push(row);
	}
	for (const plan of plans.values())
		if (!plan.reference)
			problems.push(
				`Row ${plan.rows[0].at}: add the row of the home, with yes or no for the rule.`,
			);
	return { plans: [...plans.values()], ids, problems };
}

/** What a home decided, done in one transaction that proves itself at its end. */
async function convertHome(
	tx: Tx,
	actor: Operator,
	plan: Plan,
	ids: Map<string, string>,
): Promise<HomeResult> {
	const allowed = mayConvert(actor);
	const { today } = await lockBilling(tx, allowed);
	const decided = plan.rows.find((row) => row.type === "home");
	const before = await homeBills(tx, allowed, plan.propertyId);
	const owed = (bills: Bill[]) => total(bills.map((bill) => bill.remaining));
	const result: HomeResult = {
		home: plan.reference,
		state: "unchanged",
		before: owed(before),
		after: owed(before),
		invoices: 0,
		carried: 0,
		carriedCents: 0,
		caughtUp: 0,
		caughtUpCents: 0,
		merged: 0,
		next: null,
		notes: [],
	};
	const hold = async (bills: Bill[], reason: string) => {
		const list = (await roll(tx, allowed, today)).list;
		for (const bill of bills) {
			const state = list.find((row) => row.id === bill.id);
			if (state?.excluded && state.excluded !== "Historical balance") continue;
			await tx.insert(events).values({
				...provenance(actor),
				invoiceId: bill.id,
				kind: "waiver",
				day: today,
				reason,
			});
			await logChange(tx, actor, "collection", bill.id, "waiver");
			result.state = "held";
		}
	};
	if (decided?.rule !== "yes") {
		if (decided?.hold)
			await hold(
				before.filter(
					(bill) => bill.imported && !bill.voidEntryId && bill.remaining,
				),
				decided.hold,
			);
		return result;
	}
	const start = await ledger(tx, allowed);
	const at = (row: Decision, text: string) => `Row ${row.at}: ${text}`;
	const billOf = (reference: string) =>
		before.find((bill) => bill.id === ids.get(reference));
	const rowsOf = <T extends Decision["type"]>(type: T) =>
		plan.rows.filter(
			(row): row is Extract<Decision, { type: T }> => row.type === type,
		);
	const assessments = rowsOf("assessment").map((row) => ({
		row,
		bill: billOf(row.invoice),
	}));
	const fees = rowsOf("fee").map((row) => ({ row, bill: billOf(row.invoice) }));
	requireBilling(
		assessments.length,
		`${plan.reference}: name the assessment that comes under the rule.`,
	);
	if (
		assessments.every(({ bill }) => bill?.lateFrom) &&
		fees.every(({ bill }) => bill?.voidEntryId)
	)
		return { ...result, state: "done" };
	const accounts = await lateAccounts(tx, allowed);
	for (const { row, bill } of assessments) {
		requireBilling(
			bill?.imported && !bill.voidEntryId,
			at(row, `${row.invoice} is not an imported invoice in force.`),
		);
		requireBilling(
			!looksLate(bill.items, accounts),
			at(row, `${row.invoice} is itself an invoice for late fees.`),
		);
	}
	// Each late fee becomes a line of the invoice it was charged for.
	const moves = fees.map(({ row, bill }) => {
		requireBilling(
			bill?.imported && !bill.voidEntryId,
			at(row, `${row.invoice} is not an imported invoice in force.`),
		);
		requireBilling(
			looksLate(bill.items, accounts),
			at(row, `${row.invoice} does not look like an invoice for late fees.`),
		);
		requireBilling(
			!bill.charges.some((charge) => !charge.removalId),
			at(
				row,
				`${row.invoice} has a late charge of its own. Remove that first.`,
			),
		);
		requireBilling(
			row.line || bill.items.length === 1,
			at(row, `say which line of ${row.invoice} this is.`),
		);
		const line = Number(row.line || 1);
		const item = bill.items.at(line - 1);
		requireBilling(item, at(row, `${row.invoice} has no line ${line}.`));
		requireBilling(row.month, at(row, "say which month this late fee is for."));
		requireBilling(
			row.into,
			at(row, "say which invoice this late fee belongs to."),
		);
		const target = assessments.find((one) => one.row.invoice === row.into);
		requireBilling(
			target?.bill,
			at(row, `${row.into} is not among the assessments of ${plan.reference}.`),
		);
		requireBilling(
			target.bill.fundId === bill.fundId &&
				target.bill.payerId === bill.payerId,
			at(row, `${row.into} bills another person or fund than ${row.invoice}.`),
		);
		requireBilling(
			row.month <= today.slice(0, 7) &&
				row.month >= target.bill.installments[0].dueOn.slice(0, 7),
			at(row, `${row.into} was not late in ${row.month}.`),
		);
		return { row, bill, line, item, target: target.bill };
	});
	const months = new Set<string>();
	for (const { row } of moves) {
		const key = `${row.into} twice for ${row.month}`;
		if (months.has(key)) result.notes.push(`Late fee on ${key}.`);
		months.add(key);
	}
	const paidOn = await paidByDay(tx, allowed);
	for (const old of new Set(moves.map((move) => move.bill))) {
		const own = moves
			.filter((move) => move.bill === old)
			.sort(
				(a, b) => a.row.month.localeCompare(b.row.month) || a.line - b.line,
			);
		const reference = own[0].row.invoice;
		requireBilling(
			own.length === old.items.length,
			at(
				own[0].row,
				`${reference} has ${old.items.length} lines, and the sheet names ${own.length}. Say where each belongs.`,
			),
		);
		const lines = [];
		for (const { row, item, target } of own) {
			const due = old.installments.find((part) =>
				part.dueOn.startsWith(row.month),
			)?.dueOn;
			const day = due ?? `${row.month}-01`;
			const cents = itemCents(item);
			const { position } = await putLateCharge(
				tx,
				actor,
				target,
				{
					// The last one that was due by then.
					installment: Math.max(
						0,
						target.installments.filter((part) => part.dueOn <= day).length - 1,
					),
					day,
					cents,
					month: row.month,
					carriedFrom: old.id,
					// Back to where the old invoice had put it.
					accountId: item.accountId,
				},
				today,
			);
			lines.push({ invoiceId: target.id, position, cents });
			result.carried++;
			result.carriedCents += cents;
		}
		await movePayments(tx, allowed, old, lines);
		await voidInvoice(tx, actor, {
			action: "void",
			id: old.id,
			accountingDate: today,
			reason:
				`Merged into ${[...new Set(own.map(({ target }) => target.displayNumber))].join(", ")}`.slice(
					0,
					120,
				),
		});
		result.merged++;
	}
	for (const { bill } of assessments) {
		const changed = await tx
			.update(invoices)
			.set({ imported: false, lateFrom: today })
			.where(
				and(
					allowed,
					eq(invoices.id, bill?.id ?? ""),
					eq(invoices.imported, true),
				),
			);
		requireBilling(changed.rowCount === 1);
		await logChange(tx, actor, "invoice", bill?.id ?? "", "late", {
			from: today,
		});
		result.invoices++;
	}
	if (decided.hold)
		await hold(
			assessments.flatMap(({ bill }) => bill ?? []),
			decided.hold,
		);
	for (const row of rowsOf("catchup").sort((a, b) =>
		a.month.localeCompare(b.month),
	)) {
		const target = assessments.find((one) => one.row.invoice === row.invoice);
		requireBilling(
			target?.bill,
			at(
				row,
				`${row.invoice} is not among the assessments of ${plan.reference}.`,
			),
		);
		const [bill] = await balances(tx, allowed, [target.bill.id]);
		const policy = (await roll(tx, allowed, today)).list.find(
			(one) => one.id === bill.id,
		)?.selected;
		const rule = policy?.rule;
		requireBilling(
			rule?.accountId,
			at(row, "there is no late charge rule for this invoice."),
		);
		const standing = bill.charges.filter((charge) => !charge.removalId);
		requireBilling(
			!standing.some((one) => one.carriedFrom && one.month === row.month),
			at(row, `${row.invoice} has the late fee for ${row.month} already.`),
		);
		const [cycle] = bill.installments
			.flatMap((part) =>
				lateCycles(
					{ ...part, paid: paidOn(bill.id, part.position) },
					rule,
					today,
				).map((one) => ({ ...one, part })),
			)
			.filter(
				({ day, cycle, part }) =>
					day.startsWith(row.month) &&
					!standing.some(
						(one) => one.installment === part.position && one.cycle === cycle,
					),
			);
		requireBilling(
			cycle,
			at(
				row,
				`the rule asks for no late charge on ${row.invoice} in ${row.month}.`,
			),
		);
		const cents = penalty(
			rule,
			cycle.part.cents,
			cycle.open,
			total(standing.map((one) => one.cents)),
		);
		requireBilling(cents, at(row, "the most the rule allows is reached."));
		await putLateCharge(
			tx,
			actor,
			bill,
			{
				installment: cycle.part.position,
				cycle: cycle.cycle,
				revision: policy?.revision,
				day: today,
				cents,
				month: row.month,
				note: `Catch-up for ${row.month}`,
				accountId: rule.accountId,
			},
			today,
		);
		result.caughtUp++;
		result.caughtUpCents += cents;
	}
	// The proof: the home owes what it owed and the months added, and so says the
	// ledger, account by account.
	const after = await homeBills(tx, allowed, plan.propertyId);
	result.after = owed(after);
	const end = await ledger(tx, allowed);
	let control = 0,
		rest = 0;
	for (const key of new Set([...start.keys(), ...end.keys()])) {
		const now = end.get(key),
			was = start.get(key);
		const moved = (now?.cents ?? 0) - (was?.cents ?? 0);
		if (now?.control) control += moved;
		else rest += moved;
		requireBilling(
			!moved || result.caughtUpCents,
			`${plan.reference}: this would change a balance in the ledger.`,
		);
	}
	requireBilling(
		result.after === result.before + result.caughtUpCents &&
			control === result.caughtUpCents &&
			rest === -result.caughtUpCents,
		`${plan.reference}: this would change what the home owes.`,
	);
	const rolled = (await roll(tx, allowed, today)).list.filter((row) =>
		assessments.some(({ bill }) => bill?.id === row.id),
	);
	result.next = rolled.flatMap((row) => row.next?.day ?? []).sort()[0] ?? null;
	const left = after.filter(
		(bill) =>
			bill.imported &&
			!bill.voidEntryId &&
			bill.remaining &&
			looksLate(bill.items, accounts),
	);
	const name = await namesOf(
		tx,
		left.map((bill) => bill.id),
	);
	for (const bill of left)
		result.notes.push(
			`${name(bill.id)} looks like late fees and stays an invoice of its own.`,
		);
	result.state = "changed";
	return result;
}

/** Puts the payments on the old invoice on the late fees that they paid. */
async function movePayments(
	tx: Tx,
	allowed: SQL<boolean>,
	old: Bill,
	lines: { invoiceId: string; position: number; cents: number }[],
) {
	const paid = await tx
		.select({
			receiptId: allocations.receiptId,
			position: allocations.position,
			cents: allocations.cents,
		})
		.from(allocations)
		.innerJoin(receipts, eq(receipts.id, allocations.receiptId))
		.where(
			and(
				allowed,
				eq(allocations.invoiceId, old.id),
				isNull(receipts.reversalId),
			),
		)
		.orderBy(allocations.position, receipts.receivedOn, receipts.id);
	if (!paid.length) return;
	const used = new Map<number, number>();
	const payments = paid.map((one) => {
		const before = total(
			old.installments.slice(0, one.position).map((part) => part.cents),
		);
		const from = before + (used.get(one.position) ?? 0);
		used.set(one.position, (used.get(one.position) ?? 0) + one.cents);
		return { ...one, from };
	});
	const moved = new Map<string, typeof allocations.$inferInsert>();
	for (const { line, payment, cents } of shareOut(lines, payments)) {
		const key = `${payment.receiptId}/${line.invoiceId}/${line.position}`;
		const at = moved.get(key);
		if (at) at.cents += cents;
		else
			moved.set(key, {
				receiptId: payment.receiptId,
				invoiceId: line.invoiceId,
				position: line.position,
				cents,
			});
	}
	const rows = [...moved.values()];
	requireBilling(
		total(rows.map((row) => row.cents)) === total(paid.map((one) => one.cents)),
	);
	await tx.delete(allocations).where(
		and(
			allowed,
			eq(allocations.invoiceId, old.id),
			inArray(
				allocations.receiptId,
				paid.map((one) => one.receiptId),
			),
		),
	);
	await tx.insert(allocations).values(rows);
}

/**
 * Reads the whole sheet and rehearses every home first. With one problem nothing
 * is changed anywhere. Then each home is changed in a transaction of its own, so
 * running it again goes on where it stopped.
 */
export async function convertEarlier(
	actor: Operator,
	decisions: Decision[],
	dryRun: boolean,
	database: Database,
) {
	const { plans, ids, problems } = await database.transaction((tx) =>
		plansOf(tx, mayConvert(actor), decisions),
	);
	const run = async (plan: Plan, rehearsal: boolean) => {
		try {
			return await database.transaction(async (tx) => {
				const result = await convertHome(tx, actor, plan, ids);
				if (rehearsal) throw new Rehearsed(result);
				return result;
			});
		} catch (error) {
			if (error instanceof Rehearsed) return error.result;
			throw error;
		}
	};
	const results: HomeResult[] = [];
	if (!problems.length)
		for (const plan of plans)
			try {
				results.push(await run(plan, true));
			} catch (error) {
				if (!(error instanceof PublicError)) throw error;
				problems.push(
					/^(Row|HOME)/.test(error.message)
						? error.message
						: `${plan.reference}: ${error.message}`,
				);
			}
	if (problems.length || dryRun) return { results, problems, applied: false };
	const done: HomeResult[] = [];
	for (const plan of plans) done.push(await run(plan, false));
	return { results: done, problems, applied: true };
}

/** What the command prints. It names homes by reference, and nobody. */
export function report({
	results,
	problems,
	applied,
}: Awaited<ReturnType<typeof convertEarlier>>) {
	const sum = (pick: (row: HomeResult) => number) => total(results.map(pick));
	if (problems.length)
		return [
			...problems,
			"Nothing was changed. Correct the sheet and try again.",
		];
	const count = (amount: number, one: string, more = `${one}s`) =>
		`${amount} ${amount === 1 ? one : more}`;
	const verb = {
		changed: "under the rule",
		held: "on hold",
		unchanged: "left as it is",
		done: "was done before",
	};
	return [
		...results.flatMap((row) => [
			[
				row.home,
				verb[row.state],
				`owed ${formatAmount(row.before)} before, ${formatAmount(row.after)} after`,
				row.carried &&
					`${count(row.carried, "late fee")}, ${formatAmount(row.carriedCents)} in all, carried over from ${count(row.merged, "invoice")}`,
				row.caughtUp &&
					`${count(row.caughtUp, "month")}, ${formatAmount(row.caughtUpCents)} in all, added`,
				row.state === "changed" &&
					(row.next
						? `next late charge ${row.next} if nothing is paid`
						: "no late charge ahead"),
			]
				.filter(Boolean)
				.join(" · "),
			...row.notes.map((note) => `  ${note}`),
		]),
		`${results.filter((row) => row.state === "changed").length} of ${results.length} homes, ${sum((row) => row.carried)} late fees carried over, ${sum((row) => row.caughtUp)} months added. Owed in all: ${formatAmount(sum((row) => row.before))} before, ${formatAmount(sum((row) => row.after))} after.`,
		applied ? "Done." : "This was a dry run. Nothing was changed.",
	];
}
