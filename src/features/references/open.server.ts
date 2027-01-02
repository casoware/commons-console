// Opens a record by its reference. Each kind names the rule of the list that
// shows it, so an address opens what the list does and no more. A reference of
// a record that the person may not open answers like one that does not exist.
import { and, eq, or, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { db } from "#/db";
import {
	archiveRecords,
	assessmentRuns,
	bankAccounts,
	bankTransactions,
	closings,
	custodyPackages,
	cycles,
	deposits,
	funds,
	invoices,
	journalEntries,
	ledgerAccounts,
	mailThreads,
	matters,
	meetingResolutions,
	meetings,
	migrationRuns,
	migrationSources,
	notices,
	offices,
	payables,
	people,
	properties,
	publications,
	receipts,
	reconciliations,
	submissions,
	user,
	vendorBids,
	vendorRecords,
	vendors,
	votes,
	workItems,
} from "#/db/schema";
import { type Actor, can } from "../access/access-sql.server";
import { helpsAnybody } from "../access/levels.server";
import { onDesk } from "../communications/notices.server";
import { listed } from "../custody/custody.server";
import { slugOf } from "../documents/names";
import { visible as submitted } from "../forms/visibility.server";
import { right } from "../mail/rights.server";
import { readable as matterReadable } from "../matters/access.server";
import { readable, staff, works } from "../meetings/meetings.server";
import { access as migrates } from "../migration/files.server";
import { dayOf } from "../properties/access.server";
import { shortAddress } from "../properties/address";
import { managed } from "../site/site.server";
import { rights } from "../vendors/rights.server";
import { visible as shownContest } from "../voting/rights.server";
import { type Kind, places, readReference, type Screen } from "./kinds";
import { referencesIn } from "./references.server";

type Rule = {
	table: PgTable;
	id: SQLWrapper;
	may: SQLWrapper | undefined;
	// The page of the screen, where it depends on the record.
	page?: SQL<string>;
	// What the address says after the reference, for people. Never a name, an
	// email address or a phone number.
	words?: SQLWrapper;
	spell?: (words: string) => string;
};
function rule(a: Actor, kind: Kind): Rule {
	const books = can(a, "accounting.view");
	switch (kind) {
		case "HOME":
			return {
				table: properties,
				id: properties.id,
				may: can(a, "properties.view", { propertyId: properties.id }),
				words: properties.streetAddress,
				spell: shortAddress,
			};
		case "PER":
			return {
				table: people,
				id: people.id,
				may: sql`(${can(a, "properties.view")} or exists(select 1 from property_relationship h where h.person_id=${people.id} and ${can(a, "properties.view", { propertyId: sql`h.property_id` })}))`,
			};
		case "MAT":
			return {
				table: matters,
				id: matters.id,
				may: matterReadable(a, matters.id),
				page: sql`case ${matters.status} when 'closed' then 'closed' else 'active' end`,
			};
		case "MAIL":
			return {
				table: mailThreads,
				id: mailThreads.id,
				may: right(a, "view", mailThreads.mailboxId),
			};
		case "REQ":
			return {
				table: submissions,
				id: submissions.id,
				may: or(submitted(a), can(a, "forms.assign")),
			};
		case "FORM":
		case "POST":
			return {
				table: publications,
				id: publications.familyId,
				may: managed(a, kind === "FORM"),
			};
		case "NEWS":
			return {
				table: notices,
				id: notices.id,
				may: onDesk(a),
				page: sql`case when ${notices.withdrawnAt} is not null or (${notices.approvedAt} is not null and ${notices.startsAt}<=statement_timestamp()) then 'sent'
 when ${notices.approvedAt} is not null then 'scheduled' else 'drafts' end`,
			};
		case "MTG":
			return {
				table: meetings,
				id: meetings.id,
				may: or(readable(a), staff(a)),
				page: sql`case when ${meetings.endsAt}<statement_timestamp() then 'earlier' else 'upcoming' end`,
				words: sql`${dayOf(meetings.startsAt)}||' '||${meetings.kind}`,
			};
		case "RES":
			return {
				table: meetingResolutions,
				id: meetingResolutions.id,
				may: sql`exists(select 1 from ${meetings} where ${meetings.id}=${meetingResolutions.meetingId} and ${staff(a)})`,
				page: sql`(select case when ${meetings.endsAt}<statement_timestamp() then 'earlier' else 'upcoming' end from ${meetings} where ${meetings.id}=${meetingResolutions.meetingId})`,
			};
		case "TASK":
			return { table: workItems, id: workItems.id, may: works(a) };
		case "VOTE":
			return { table: votes, id: votes.id, may: shownContest(a) };
		case "INV":
			return {
				table: invoices,
				id: invoices.id,
				may: books,
				page: sql`case when ${invoices.entryId} is null then 'draft' else 'invoices' end`,
			};
		case "PAY":
			return { table: receipts, id: receipts.id, may: books };
		case "DEP":
			return { table: deposits, id: deposits.id, may: books };
		case "RUN":
			return {
				table: assessmentRuns,
				id: assessmentRuns.id,
				may: and(books, can(a, "accounting.post")),
			};
		case "CYC":
			return { table: cycles, id: cycles.id, may: books };
		case "VEN":
			return { table: vendors, id: vendors.id, may: rights(a).view };
		case "BILL":
			return {
				table: payables,
				id: payables.id,
				may: rights(a).bills,
				page: sql`case ${payables.kind} when 'reimbursement' then 'reimbursements' else 'payables' end`,
			};
		case "BID":
			return { table: vendorBids, id: vendorBids.id, may: rights(a).view };
		case "SVC":
			return {
				table: vendorRecords,
				id: vendorRecords.id,
				may: and(
					rights(a).view,
					or(eq(vendorRecords.kind, "service"), rights(a).private),
				),
			};
		case "JE":
			return { table: journalEntries, id: journalEntries.id, may: books };
		case "LINE":
			return { table: bankTransactions, id: bankTransactions.id, may: books };
		case "BANK":
			return { table: bankAccounts, id: bankAccounts.id, may: books };
		case "FUND":
			return { table: funds, id: funds.id, may: books, words: funds.code };
		case "ACCT":
			return {
				table: ledgerAccounts,
				id: ledgerAccounts.id,
				may: books,
				words: ledgerAccounts.code,
			};
		case "CLOSE":
			return { table: closings, id: closings.id, may: books };
		case "REC":
			return { table: reconciliations, id: reconciliations.id, may: books };
		case "OFF":
			return {
				table: offices,
				id: offices.id,
				may: can(a, "access.manage"),
				words: offices.title,
			};
		case "USER":
			return {
				table: user,
				id: user.id,
				may: helpsAnybody(a, "view"),
				page: sql`case when ${user.closedAt} is null then 'open' else 'closed' end`,
			};
		case "EXP":
			return {
				table: custodyPackages,
				id: custodyPackages.id,
				may: listed(a),
			};
		case "SRC":
			return {
				table: migrationSources,
				id: migrationSources.id,
				may: migrates(a),
			};
		case "IMP":
			return { table: migrationRuns, id: migrationRuns.id, may: migrates(a) };
		case "ARC":
			return {
				table: archiveRecords,
				id: archiveRecords.id,
				may: migrates(a),
			};
	}
}
/** The record that an address of this screen names, or null. */
export async function openRecord(
	database: typeof db,
	a: Actor,
	screen: Screen,
	given: string,
) {
	const named = readReference(given);
	if (!named || !(named.prefix in places)) return null;
	const kind = named.prefix as Kind;
	if (places[kind].to !== screen) return null;
	const { table, id, may, page, words, spell = (text) => text } = rule(a, kind);
	const [row] = await database
		.select({
			id: sql<string>`${id}::text`,
			page: sql<string | null>`${page ?? null}`,
			words: sql<string | null>`${words ?? null}`,
			// Support can ask for it. Nobody else sees it on a page.
			superuser: can(a, "access.manage"),
		})
		.from(table)
		.where(
			and(
				sql`${id}::text=(select named.record_id from record_reference named where named.reference=${named.reference})`,
				may,
			),
		)
		.limit(1);
	if (!row) return null;
	return {
		kind,
		reference: named.reference,
		id: row.id,
		page: row.page,
		words: row.words === null ? null : slugOf(spell(row.words)),
		superuser: row.superuser,
	};
}
/** What to call the record that a message names by its ID, if it opens. */
export async function referenceForMail(
	database: typeof db,
	a: Actor,
	screen: Screen,
	id: string,
) {
	const { [id]: reference } = await referencesIn(database, id);
	const found = reference
		? await openRecord(database, a, screen, reference)
		: null;
	return found?.reference ?? null;
}
