import { randomUUID } from "node:crypto";
import { and, eq, isNull, or, type SQL, sql } from "drizzle-orm";
import {
	payableAuthority as authority,
	bankAccounts,
	payables as bills,
	vendorConflicts as conflicts,
	payableCredits as credits,
	payableHistory as events,
	funds,
	accessGrants as grants,
	ledgerAccounts,
	payablePayments as payments,
	user,
	vendors,
} from "#/db/schema";
import { type Actor, assigned } from "../access/access-sql.server";
import { postEntry } from "../accounting/journal.server";
import { resolvePostingSetup } from "../accounting/setup.server";
import { contractChange } from "./contracts.server";
import { directory } from "./directory.server";
import { duplicates, store } from "./evidence.server";
import type { Command } from "./input";
import {
	audit,
	author,
	type Database,
	ensure,
	lock,
	rights,
	type Tx,
} from "./rights.server";

type Bill = typeof bills.$inferSelect;
const payable = (bill: Bill) =>
	bill.state === "approved" || bill.state === "partial";
const get = (tx: Tx, access: SQL<boolean>, id: string) =>
	tx
		.select()
		.from(bills)
		.where(and(access, eq(bills.id, id)))
		.for("update");
async function history(
	tx: Tx,
	a: Actor,
	payableId: string,
	action: string,
	reason = "",
) {
	await tx.insert(events).values({ payableId, action, reason, ...author(a) });
	await audit(tx, a, action, payableId, "payable");
}
async function coding(
	tx: Tx,
	scope: SQL<boolean>,
	input: { fundId: string; accountId: string },
) {
	const [active] = await tx
		.select({ id: ledgerAccounts.id })
		.from(ledgerAccounts)
		.innerJoin(funds, eq(funds.id, input.fundId))
		.where(
			and(
				scope,
				eq(funds.active, true),
				eq(ledgerAccounts.id, input.accountId),
				eq(ledgerAccounts.kind, "expense"),
				eq(ledgerAccounts.active, true),
			),
		);
	ensure(active, "Choose an active expense account and fund.");
}
async function allowedReview(
	tx: Tx,
	a: Actor,
	bill: Bill,
	scope: SQL<boolean>,
) {
	ensure(
		bill.state === "review" && bill.claimantId !== a.userId,
		"A different reviewer is required.",
	);
	const [limit] = await tx
		.select({ id: authority.grantId })
		.from(authority)
		.innerJoin(grants, eq(grants.id, authority.grantId))
		.where(
			and(
				scope,
				eq(grants.action, "accounting.approve"),
				assigned(a),
				eq(authority.enabled, true),
				or(isNull(authority.maximum), sql`${authority.maximum}>=${bill.cents}`),
				or(
					eq(authority.allowPreparer, true),
					sql`not exists(select 1 from ${events} where ${events.payableId}=${bill.id} and ${events.actorId}=${a.userId} and ${events.action} in ('draft','edit','submit'))`,
				),
				sql`not exists(select 1 from ${conflicts} where ${conflicts.vendorId}=${bill.vendorId} and ${conflicts.userId}=${a.userId} and ${conflicts.resolvedAt} is null)`,
			),
		)
		.for("share");
	ensure(limit, "Check approval authority, amount limits and conflicts.");
	return limit.id;
}
async function settle(tx: Tx, scope: SQL<boolean>, bill: Bill, cents: number) {
	const next = bill.settled + cents;
	ensure(
		payable(bill) && next <= bill.cents,
		"Amount must fit the approved balance.",
	);
	const [saved] = await tx
		.update(bills)
		.set({
			settled: next,
			state: next === bill.cents ? "paid" : "partial",
			revision: bill.revision + 1,
		})
		.where(and(scope, eq(bills.id, bill.id), eq(bills.revision, bill.revision)))
		.returning({ id: bills.id });
	ensure(saved);
}
async function approve(
	tx: Tx,
	a: Actor,
	bill: Bill,
	input: Extract<Command, { action: "approve" }>,
	scope: SQL<boolean>,
) {
	const { accountingDate } = input;
	const grant = await allowedReview(tx, a, bill, scope);
	const duplicate = (await duplicates(tx, a, scope)).includes(bill.id);
	ensure(
		input.confirmed && (!duplicate || input.reason),
		"Review the possible duplicate and record the reason to proceed.",
	);
	await coding(tx, scope, bill);
	let controlId: string | undefined;
	const credit = bill.kind === "credit";
	if (credit) {
		const [link] = await tx
			.select()
			.from(credits)
			.where(and(scope, eq(credits.payableId, bill.id)));
		const [parent] = await get(tx, scope, link.originalId);
		ensure(
			parent &&
				parent.vendorId === bill.vendorId &&
				parent.accountId === bill.accountId &&
				parent.fundId === bill.fundId,
		);
		controlId = parent.controlId ?? undefined;
		await settle(tx, scope, parent, bill.cents);
		await history(tx, a, parent.id, "credit", bill.invoiceNumber);
	} else {
		const setup = await resolvePostingSetup(
			tx,
			scope,
			accountingDate,
			bill.fundId,
			["payables"],
		);
		controlId = setup.accounts.get("payables")?.id;
	}
	ensure(controlId);
	const base = {
		vendorId: bill.vendorId ?? undefined,
		fundId: bill.fundId,
		cents: bill.cents,
	};
	const entry = await postEntry(tx, a, {
		sourceType: "payable",
		sourceId: bill.id,
		kind: "source",
		currency: "USD",
		accountingDate,
		serviceDate: bill.serviceDate,
		reference: bill.invoiceNumber,
		lines: [
			{ ...base, side: credit ? "credit" : "debit", accountId: bill.accountId },
			{ ...base, side: credit ? "debit" : "credit", accountId: controlId },
		],
	});
	const [saved] = await tx
		.update(bills)
		.set({
			entryId: entry.id,
			controlId,
			settled: credit ? bill.cents : 0,
			state: credit ? "applied" : "approved",
			revision: bill.revision + 1,
		})
		.where(
			and(scope, eq(bills.id, bill.id), eq(bills.revision, input.revision)),
		)
		.returning({ id: bills.id });
	ensure(saved);
	await audit(tx, a, "approval", bill.id, "payable", {
		grant,
		duplicate,
		entryId: entry.id,
	});
	await history(tx, a, bill.id, "approved", input.reason);
}
async function pay(
	tx: Tx,
	a: Actor,
	bill: Bill,
	input: Extract<Command, { action: "pay" }>,
	scope: SQL<boolean>,
) {
	ensure(
		bill.controlId && payable(bill),
		"Approval is required before payment.",
	);
	const { bankId, method, cents, reference, accountingDate, paidOn } = input;
	const [bank] = await tx
		.select({ accountId: bankAccounts.accountId })
		.from(bankAccounts)
		.where(and(scope, eq(bankAccounts.id, bankId)));
	ensure(bank);
	await settle(tx, scope, bill, cents);
	const id = randomUUID();
	const base = {
		vendorId: bill.vendorId ?? undefined,
		fundId: bill.fundId,
		cents,
	};
	const entry = await postEntry(tx, a, {
		sourceType: "payable.payment",
		sourceId: id,
		kind: "source",
		currency: "USD",
		accountingDate,
		paymentDate: paidOn,
		reference,
		lines: [
			{ ...base, side: "debit", accountId: bill.controlId },
			{ ...base, side: "credit", accountId: bank.accountId },
		],
	});
	await tx.insert(payments).values({
		id,
		payableId: bill.id,
		bankId,
		method,
		cents,
		reference,
		paidOn,
		entryId: entry.id,
		...author(a),
	});
	await history(tx, a, bill.id, "payment", reference);
}

export async function changeVendor(
	database: Database,
	a: Actor,
	input: Command,
	files = store,
) {
	const access = rights(a);
	return files.transaction(database, async (tx, pending) => {
		switch (input.action) {
			case "bid":
			case "award":
			case "record":
				return contractChange(tx, a, input, files, pending);
			case "profile":
			case "archive":
			case "private":
			case "authority":
			case "conflict":
			case "clear":
				return directory(tx, a, input);
		}
		const scope =
			input.action === "approve"
				? access.approve
				: input.action === "pay"
					? access.pay
					: input.action === "review"
						? access.review
						: access.draft;
		await lock(tx, scope);
		if (
			input.action === "draft" ||
			input.action === "reimburse" ||
			input.action === "credit"
		) {
			const base = {
				...author(a),
				invoiceNumber: input.invoiceNumber,
				cents: input.cents,
				description: input.description,
				serviceDate: input.serviceDate,
			};
			let values: typeof bills.$inferInsert;
			if (input.action === "credit") {
				const [parent] = await get(tx, scope, input.originalId);
				ensure(
					parent?.vendorId &&
						payable(parent) &&
						input.cents <= parent.cents - parent.settled,
					"Choose an approved vendor balance.",
				);
				values = {
					...base,
					kind: "credit",
					vendorId: parent.vendorId,
					payee: parent.payee,
					accountId: parent.accountId,
					fundId: parent.fundId,
				};
			} else {
				const fields = {
					...base,
					dueDate: input.dueDate,
					fundId: input.fundId,
					accountId: input.accountId,
				};
				if (input.action === "reimburse") {
					const [claimant] = await tx
						.select({ id: user.id, name: user.name })
						.from(user)
						.where(and(scope, eq(user.id, input.claimantId)));
					ensure(claimant);
					values = {
						...fields,
						kind: "reimbursement",
						claimantId: claimant.id,
						payee: claimant.name,
					};
				} else {
					const [vendor] = await tx
						.select({ id: vendors.id, name: vendors.legalName })
						.from(vendors)
						.where(
							and(
								scope,
								eq(vendors.id, input.vendorId),
								eq(vendors.active, true),
							),
						);
					ensure(vendor, "Choose an active vendor.");
					values = {
						...fields,
						kind: input.kind,
						vendorId: vendor.id,
						payee: vendor.name,
					};
				}
			}
			await coding(tx, scope, values);
			const [bill] = await tx
				.insert(bills)
				.values(values)
				.returning({ id: bills.id });
			if (input.action === "credit")
				await tx
					.insert(credits)
					.values({ payableId: bill.id, originalId: input.originalId });
			await files.add(tx, a, bill.id, input.evidence, pending);
			await history(tx, a, bill.id, "draft");
			return bill.id;
		}
		const [bill] = await get(tx, scope, input.id);
		ensure(bill && bill.revision === input.revision);
		if (input.action === "pay") await pay(tx, a, bill, input, scope);
		else if (input.action === "approve")
			await approve(tx, a, bill, input, scope);
		else {
			let patch: Partial<Bill>;
			if (input.action === "review") {
				await allowedReview(tx, a, bill, scope);
				patch = { state: input.decision };
			} else if (input.action === "submit") {
				ensure(bill.state === "draft");
				patch = { state: "review" };
			} else {
				ensure(bill.state === "draft" || bill.state === "returned");
				if (bill.kind === "credit")
					ensure(
						input.fundId === bill.fundId && input.accountId === bill.accountId,
					);
				await coding(tx, scope, input);
				const {
					invoiceNumber,
					cents,
					description,
					fundId,
					accountId,
					serviceDate,
					dueDate,
				} = input;
				patch = {
					state: "draft",
					invoiceNumber,
					cents,
					description,
					fundId,
					accountId,
					serviceDate,
					dueDate,
				};
			}
			const [saved] = await tx
				.update(bills)
				.set({ ...patch, revision: bill.revision + 1 })
				.where(
					and(
						scope,
						eq(bills.id, input.id),
						eq(bills.revision, input.revision),
					),
				)
				.returning({ id: bills.id });
			ensure(saved);
			if (input.action === "edit" && input.evidence)
				await files.add(tx, a, bill.id, input.evidence, pending);
			await history(
				tx,
				a,
				bill.id,
				input.action === "review" ? input.decision : input.action,
				input.action === "review" ? input.reason : "",
			);
		}
		return bill.id;
	});
}
