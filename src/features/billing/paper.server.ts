import { renderPdf } from "#/lib/pdf.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { formatAmount } from "../accounting/journal";
import { recordedAddress } from "../properties/address";
import { type Invoice, numberOf } from "./context.server";
import { chargeKinds, itemCents } from "./model";
export const originals = createPrivateFiles(["invoices"]);

export function invoicePaper(
	row: Invoice,
	issuedAt: Date,
	draft = false,
	logo?: Buffer,
) {
	const {
		recipient,
		property,
		association,
		policy,
		remittance,
		terms,
		delivery,
		reminders,
	} = row.snapshot;
	return {
		title: `${draft ? "DRAFT · " : ""}${association} · ${policy.title}`,
		logo,
		reference: `${numberOf(row)} · Issue date ${row.issueDate}`,
		issuedAt,
		sections: [
			{
				heading: "Bill to",
				body: [
					recipient.name,
					recipient.address,
					property && `Property · ${recordedAddress(property)}`,
				]
					.filter(Boolean)
					.join("\n"),
			},
			{
				heading: "Charges",
				body: row.items
					.map(
						(item) =>
							`${chargeKinds[item.kind]} · ${item.description}\n${item.quantity / 1000} × ${formatAmount(item.unitCents)} = ${formatAmount(itemCents(item))}`,
					)
					.join("\n\n"),
			},
			{
				heading: `Total due · ${formatAmount(row.totalCents)} USD`,
				body: row.installments
					.map((item) => `${item.dueOn} · ${formatAmount(item.cents)}`)
					.join("\n"),
			},
			{ heading: "Terms", body: terms },
			{
				heading: "Remit payment",
				body: `${remittance}\n${policy.instructions}`,
			},
			{ heading: "Delivery and reminders", body: `${delivery} · ${reminders}` },
		],
	};
}

export function invoicePdf(
	row: Invoice,
	issuedAt: Date,
	zone: string,
	draft = false,
	logo?: Buffer,
) {
	return renderPdf(invoicePaper(row, issuedAt, draft, logo), zone);
}
