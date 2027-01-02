import { renderPdf } from "#/lib/pdf.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { formatAmount } from "../accounting/journal";
import { recordedAddress } from "../properties/address";
import { type balances, type Invoice, numberOf } from "./context.server";
import { chargeKinds, itemCents, type Snapshot } from "./model";
export const originals = createPrivateFiles(["invoices"]);

const billTo = ({ recipient, property }: Snapshot) => ({
	heading: "Bill to",
	body: [
		recipient.name,
		recipient.address,
		property && `Property · ${recordedAddress(property)}`,
	]
		.filter(Boolean)
		.join("\n"),
});
const charged = (row: Pick<Invoice, "items">) => ({
	heading: "Charges",
	body: row.items
		.map(
			(item) =>
				`${chargeKinds[item.kind]} · ${item.description}\n${item.quantity / 1000} × ${formatAmount(item.unitCents)} = ${formatAmount(itemCents(item))}`,
		)
		.join("\n\n"),
});
const remit = ({ remittance, policy }: Snapshot) => ({
	heading: "Remit payment",
	body: `${remittance}\n${policy.instructions}`,
});

/** The invoice as it was issued. */
export function invoicePaper(
	row: Invoice,
	issuedAt: Date,
	draft = false,
	logo?: Buffer,
) {
	const { association, policy, terms, delivery, reminders } = row.snapshot;
	return {
		title: `${draft ? "DRAFT · " : ""}${association} · ${policy.title}`,
		logo,
		reference: `${numberOf(row)} · Issue date ${row.issueDate}`,
		issuedAt,
		sections: [
			billTo(row.snapshot),
			charged(row),
			{
				heading: `Total due · ${formatAmount(row.totalCents)} USD`,
				body: row.installments
					.map((item) => `${item.dueOn} · ${formatAmount(item.cents)}`)
					.join("\n"),
			},
			{ heading: "Terms", body: terms },
			remit(row.snapshot),
			{ heading: "Delivery and reminders", body: `${delivery} · ${reminders}` },
		],
	};
}

/** The invoice as it stands: what late charges and payments made of it. */
export function currentPaper(
	row: Awaited<ReturnType<typeof balances>>[number],
	settled: { on: string; label: string; cents: number }[],
	today: string,
	logo?: Buffer,
) {
	const open = row.parts.filter((part) => part.remaining > 0);
	return {
		title: `${row.snapshot.association} · ${row.snapshot.policy.title}`,
		logo,
		reference: `${row.displayNumber} · Issue date ${row.issueDate} · As of ${today}`,
		issuedAt: new Date(),
		sections: [
			billTo(row.snapshot),
			charged(row),
			...(row.charges.length
				? [
						{
							heading: "Late charges",
							body: row.charges
								.map(
									(charge) =>
										`${charge.day} · ${formatAmount(charge.cents)} · ${charge.month ? `for ${charge.month}` : `for the installment due ${charge.lateSince}`}${charge.removedOn ? `\nRemoved ${charge.removedOn} · ${charge.reason}` : ""}`,
								)
								.join("\n"),
						},
					]
				: []),
			...(settled.length
				? [
						{
							heading: "Payments and credits",
							body: settled
								.map(
									({ on, label, cents }) =>
										`${on} · ${label} · ${formatAmount(cents)}`,
								)
								.join("\n"),
						},
					]
				: []),
			{
				heading: `Balance now · ${formatAmount(row.remaining)} USD`,
				body:
					open
						.map(
							(part) =>
								`${part.late ? "Late charge of" : part.dueOn < today ? "Past due since" : "Due"} ${part.dueOn} · ${formatAmount(part.remaining)}`,
						)
						.join("\n") || "Paid",
			},
			{ heading: "Terms", body: row.snapshot.terms },
			remit(row.snapshot),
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
