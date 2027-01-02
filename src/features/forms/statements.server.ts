import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import {
	association,
	documentVersions as files,
	properties,
} from "#/db/schema";
import { formatAmount } from "../accounting/journal";
import type { Tx } from "../billing/context.server";
import { libraryVersion } from "../documents/publications.server";
import { fullAddress } from "../properties/address";
import type { Database } from "../site/site.server";
import { check } from "./fees.server";
import type { Statement } from "./schema";

export function publicFiles(tx: Database, scope: SQL, ids?: string[]) {
	return tx
		.select({ id: files.id, name: files.name, hash: files.sha256 })
		.from(files)
		.where(
			and(
				scope,
				libraryVersion(null),
				ids ? inArray(files.id, ids) : undefined,
			),
		)
		.orderBy(files.id);
}
export async function assemble(
	tx: Tx,
	scope: SQL,
	propertyId: string,
	asOf: string,
	notes: string,
	ids: string[],
): Promise<Statement> {
	const [home] = await tx
		.select({
			lot: properties.lotId,
			street: properties.streetAddress,
			association: association.displayName,
		})
		.from(properties)
		.innerJoin(association, eq(association.singleton, true))
		.where(
			and(
				scope,
				eq(properties.id, propertyId),
				eq(properties.status, "active"),
			),
		)
		.for("share");
	check(home?.association);
	const documents = await publicFiles(tx, scope, ids);
	check(documents.length === ids.length);
	// Cut off both original entries and reversals by accounting date. Exclude
	// personal payee details, individual receipts and restricted ledger notes.
	const items = await tx.execute<{
		ref: string;
		date: string;
		remaining: string;
	}>(sql`
 select e.reference as ref,i.issue_date::text as date,
 (i.total_cents+coalesce((select sum(c.cents) from invoice_charge c join journal_entry added on added.id=c.entry_id
 left join journal_entry gone on gone.id=c.removal_id
 where c.invoice_id=i.id and added.accounting_date<=${asOf} and (gone.id is null or gone.accounting_date>${asOf})),0)
 -coalesce((select sum(a.cents) from receipt_allocation a
 join billing_receipt r on r.id=a.receipt_id join journal_entry j on j.id=r.entry_id
 left join journal_entry rev on rev.id=r.reversal_id
 where a.invoice_id=i.id and j.accounting_date<=${asOf} and (rev.id is null or rev.accounting_date>${asOf})),0))::text as remaining
 from invoice i join journal_entry e on e.id=i.entry_id left join journal_entry v on v.id=i.void_entry_id
 where i.property_id=${propertyId} and e.accounting_date<=${asOf} and (v.id is null or v.accounting_date>${asOf}) and ${scope} order by i.number`);
	const [totals] = (
		await tx.execute<{ receivables: string; unapplied: string }>(sql`
 select coalesce(sum(case when l.side='debit' then l.cents else -l.cents end) filter(where l.purpose='receivables'),0)::text as receivables,
 coalesce(sum(case when l.side='credit' then l.cents else -l.cents end) filter(where l.purpose='unapplied'),0)::text as unapplied
 from journal_line l join journal_entry e on e.id=l.entry_id where l.property_id=${propertyId} and e.accounting_date<=${asOf} and ${scope}`)
	).rows;
	return {
		...home,
		association: home.association,
		...totals,
		open: items.rows.filter((i) => i.remaining !== "0"),
		notes,
		documents,
	};
}
export async function statementPDF(
	reference: string,
	asOf: string,
	issuedAt: Date,
	record: Statement,
	zone: string,
) {
	const { renderPdf } = await import("#/lib/pdf.server");
	const money = (value: string) => formatAmount(BigInt(value));
	return renderPdf(
		{
			title: record.association,
			reference: `Closing statement · ${reference}`,
			issuedAt,
			sections: [
				{
					heading: fullAddress(record.street),
					body: `As of ${asOf} · USD\nReceivables ${money(record.receivables)}\nUnapplied credits ${money(record.unapplied)}`,
				},
				{
					heading: "Open invoices",
					body:
						record.open
							.map((i) => `${i.date} · ${i.ref} · ${money(i.remaining)}`)
							.join("\n") || "None",
				},
				{ heading: "Additional items", body: record.notes || "None recorded" },
				{
					heading: "Supporting documents",
					body:
						record.documents.map((d) => d.name).join("\n") || "None selected",
				},
			],
		},
		zone,
	);
}
