import { and, asc, desc, eq, isNull, or, sql } from "drizzle-orm";
import {
	accessGrants,
	association,
	bankAccounts,
	bankTransactions,
	clearanceEvents,
	payableEvidence as evidence,
	funds,
	payableHistory as history,
	journalEntries,
	journalLines,
	ledgerAccounts,
	payableAuthority as limits,
	mailMessages as messages,
	offices,
	payableCredits,
	payables,
	payablePayments as payments,
	user,
	vendorConflicts,
	vendors,
} from "#/db/schema";
import { type Actor, inForce } from "../access/access-sql.server";
import { needsRight } from "../access/rights";
import { today } from "../properties/access.server";
import { approvalProblem } from "./approval";
import { standing } from "./approval.server";
import { contractData } from "./contracts.server";
import { readPrivate } from "./directory.server";
import { duplicates, visibleMail } from "./evidence.server";
import type { Selection } from "./input";
import { type Database, ensure, rights } from "./rights.server";
import { timeline } from "./timeline.server";

export async function readVendors(
	database: Database,
	a: Actor,
	input: Selection,
) {
	const r = rights(a);
	return database.transaction(async (tx) => {
		const [context] = await tx
			.select({ access: r, today: sql<string>`${today}::text` })
			.from(association)
			.where(or(r.view, r.manage));
		ensure(context, needsRight("vendors.view"));
		const { access } = context;
		const list = await tx
			.select()
			.from(vendors)
			.where(r.view)
			.orderBy(asc(vendors.displayName));
		const positions = await tx
			.select({ id: offices.id, title: offices.title })
			.from(offices)
			.where(and(r.view, eq(offices.kind, "officer")))
			.orderBy(asc(offices.title));
		const people = await tx
			.select({ id: user.id, name: user.name })
			.from(user)
			.where(or(r.conflict, r.draft))
			.orderBy(asc(user.name));
		const authority = await tx
			.select({
				id: accessGrants.id,
				person: user.name,
				office: offices.title,
				holders: sql<
					string | null
				>`(select string_agg(u.name,', ' order by u.name) from office_term t join "user" u on u.id=t.user_id where t.office_id=${accessGrants.officeId} and ${inForce("t")})`,
				endsAt: accessGrants.endsAt,
				rule: limits,
			})
			.from(accessGrants)
			.leftJoin(limits, eq(accessGrants.id, limits.grantId))
			.leftJoin(user, eq(user.id, accessGrants.userId))
			.leftJoin(offices, eq(offices.id, accessGrants.officeId))
			.where(
				and(
					r.manage,
					eq(accessGrants.action, "accounting.approve"),
					isNull(accessGrants.revokedAt),
				),
			)
			.orderBy(asc(offices.title), asc(user.name), asc(accessGrants.id));
		const conflicts = await tx
			.select({
				id: vendorConflicts.id,
				userId: vendorConflicts.userId,
				person: user.name,
				// Who the vendor is stays with those who may see vendors.
				vendor: sql<
					string | null
				>`case when ${r.view} then ${vendors.displayName} end`,
			})
			.from(vendorConflicts)
			.innerJoin(user, eq(user.id, vendorConflicts.userId))
			.innerJoin(vendors, eq(vendors.id, vendorConflicts.vendorId))
			.where(and(or(r.manage, r.conflict), isNull(vendorConflicts.resolvedAt)))
			.orderBy(asc(user.name), asc(vendorConflicts.id));
		const details =
			input.private && input.vendorId && access.private
				? await readPrivate(tx, a, input.vendorId)
				: null;
		const accounts = await tx
			.select({
				id: ledgerAccounts.id,
				name: ledgerAccounts.name,
				code: ledgerAccounts.code,
				active: ledgerAccounts.active,
			})
			.from(ledgerAccounts)
			.where(and(r.bills, eq(ledgerAccounts.kind, "expense")))
			.orderBy(asc(ledgerAccounts.code));
		const categories = await tx
			.select()
			.from(funds)
			.where(r.bills)
			.orderBy(asc(funds.code));
		const banks = await tx
			.select({
				id: bankAccounts.id,
				code: ledgerAccounts.code,
				name: ledgerAccounts.name,
				active: ledgerAccounts.active,
				// One more than the highest of the checks written lately.
				nextCheck: sql<string | null>`(select (max(n::bigint)+1)::text from (
 select n from (select substring(pm.reference from '^[^0-9]*([0-9]{1,9})$') as n,pm.paid_on as day from ${payments} pm where pm.bank_id=${bankAccounts.id} and pm.method='check'
 union all select t.check_number,t.occurred_on from ${bankTransactions} t where t.bank_id=${bankAccounts.id} and t.check_number is not null) used
 where n ~ '^[0-9]{1,9}$' order by day desc limit 20) latest)`,
			})
			.from(bankAccounts)
			.innerJoin(ledgerAccounts, eq(ledgerAccounts.id, bankAccounts.accountId))
			.where(r.bills);
		const bills = await tx
			.select()
			.from(payables)
			.where(r.bills)
			.orderBy(desc(payables.createdAt));
		// Said beside the bill before anyone fills in a form that will be refused.
		const own = access.review ? await standing(tx, a, r.review) : null;
		const facts = own ? await own.facts() : [];
		const undecidable = facts.flatMap(({ id, ...fact }) => {
			const cents = bills.find((bill) => bill.id === id)?.cents;
			const why =
				cents === undefined
					? null
					: approvalProblem({ cents, ...fact }, own?.limits ?? []);
			return why ? [{ id, why }] : [];
		});
		const attention = access.bills ? await duplicates(tx, a, r.bills) : [];
		const credits = await tx.select().from(payableCredits).where(r.bills);
		const events = await tx
			.select({
				id: history.id,
				payableId: history.payableId,
				action: history.action,
				createdAt: history.createdAt,
				reason: history.reason,
				actor: user.name,
				office: offices.title,
			})
			.from(history)
			.innerJoin(user, eq(history.actorId, user.id))
			.leftJoin(offices, eq(history.officeId, offices.id))
			.where(r.bills)
			.orderBy(asc(history.createdAt));
		const paid = await tx
			.select({
				payment: payments,
				lineId: journalLines.id,
				accountingDate: journalEntries.accountingDate,
				clearedOn: sql<
					string | null
				>`(select c.cleared_on::text from ${clearanceEvents} c where c.line_id=${journalLines.id} order by c.revision desc limit 1)`,
			})
			.from(payments)
			.innerJoin(journalEntries, eq(journalEntries.id, payments.entryId))
			.innerJoin(
				journalLines,
				and(
					eq(journalLines.entryId, payments.entryId),
					eq(journalLines.side, "credit"),
				),
			)
			.where(r.bills)
			.orderBy(asc(payments.paidOn));
		const voids = await tx
			.select({
				entryId: journalEntries.id,
				accountingDate: journalEntries.accountingDate,
				reason: journalEntries.reference,
				recordedAt: journalEntries.postedAt,
				actor: user.name,
				office: offices.title,
				cents:
					sql<number>`(select l.cents from ${journalLines} l where l.entry_id=${journalEntries.id} and l.position=1)`.mapWith(
						Number,
					),
			})
			.from(journalEntries)
			.innerJoin(user, eq(user.id, journalEntries.actorId))
			.leftJoin(offices, eq(offices.id, journalEntries.officeId))
			.where(
				and(
					r.bills,
					sql`${journalEntries.id} in (select void_entry_id from ${payables} union all select void_entry_id from ${payments})`,
				),
			);
		const uploads = await tx
			.select({
				id: evidence.id,
				payableId: evidence.payableId,
				name: evidence.name,
			})
			.from(evidence)
			.where(and(r.bills, isNull(evidence.messageId)));
		const links = await tx
			.select({
				id: evidence.id,
				payableId: evidence.payableId,
				subject: messages.subject,
				threadId: messages.threadId,
				messageId: messages.id,
			})
			.from(evidence)
			.innerJoin(messages, eq(evidence.messageId, messages.id))
			.where(and(r.bills, visibleMail(a)));
		const mail = input.mail
			? await tx
					.select({
						id: messages.id,
						receivedAt: messages.receivedAt,
						sender: messages.sender,
						subject: messages.subject,
					})
					.from(messages)
					.where(
						and(
							r.draft,
							visibleMail(a),
							input.messageId ? eq(messages.id, input.messageId) : undefined,
							input.search
								? sql`position(lower(${input.search}) in lower(concat_ws(' ',${messages.sender},${messages.subject})))>0`
								: undefined,
						),
					)
					.orderBy(desc(messages.receivedAt))
					.limit(100)
			: [];
		return {
			timeline:
				input.contracts && access.bills
					? await timeline(tx, a)
					: { years: [], matches: [] },
			contracts:
				input.contracts && access.view
					? await contractData(tx, a)
					: {
							contracts: [],
							history: [],
							attachments: [],
							proposals: [],
							resolutions: [],
							today: "",
						},
			access,
			list,
			positions,
			people,
			authority,
			conflicts,
			details,
			accounts,
			funds: categories,
			banks,
			bills,
			undecidable,
			// What this person may approve, for an expense that is paid already.
			limits: own?.limits ?? [],
			attention,
			credits,
			events,
			paid,
			voids,
			today: context.today,
			uploads,
			links,
			mail,
		};
	});
}
