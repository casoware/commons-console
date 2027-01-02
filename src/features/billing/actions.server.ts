import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { type Actor, requireActor } from "#/features/access/access.server";
import { refusalText } from "#/lib/fault.server";
import { formatAmount } from "../accounting/journal";
import { recheckReceipt } from "../payments/late.server";
import { authorize, type Tx } from "./context.server";
import { sendInvoices } from "./delivery.server";
import { assignPayments } from "./imported.server";
import {
	createDraft,
	discardDraft,
	editDraft,
	issueInvoice,
	issueRun,
	savePolicy,
	saveRun,
	voidInvoice,
} from "./invoices.server";
import type { Change } from "./model";
import {
	allocateReceipt,
	deposit,
	redateReceipt,
	reverseDeposit,
	reverseReceipt,
} from "./settlement.server";

export async function requestActor() {
	setResponseHeader("Cache-Control", "private, no-store");
	return requireActor(getRequestHeaders());
}
export async function action<T>(work: (actor: Actor) => Promise<T>) {
	try {
		return { result: await work(await requestActor()), error: null };
	} catch (error) {
		return {
			result: null,
			error: refusalText(
				error,
				"Unable to confirm the result. Review the record and your access.",
			),
		};
	}
}
/** Takes back the late charges that this payment came in time for. */
async function settled(tx: Tx, actor: Actor, receiptId: string) {
	const removed = await recheckReceipt(tx, authorize(actor, "view"), receiptId);
	return [
		"Saved.",
		...removed.map(({ number, cents, due, credit, blocked }) =>
			blocked
				? `This payment came in time for late charge ${number}, which could not be removed by itself. ${blocked}`
				: `Late charge ${number} of ${formatAmount(cents)} was removed, because this payment came in time.${due ? ` A late charge of ${formatAmount(due)} takes its place.` : ""}${credit ? ` ${formatAmount(credit)} paid on it is now credit.` : ""}`,
		),
	].join(" ");
}
export async function change(actor: Actor, input: Change) {
	return db.transaction(async (tx) => {
		switch (input.action) {
			case "policy":
				await savePolicy(tx, actor, input);
				break;
			case "draft":
				await createDraft(tx, actor, input.id, input.draft);
				break;
			case "edit":
				await editDraft(tx, actor, input);
				break;
			case "discard":
				await discardDraft(tx, actor, input);
				return "Draft discarded.";
			case "send":
				return sendInvoices(tx, actor, input);
			case "issue":
				await issueInvoice(tx, actor, input.id, input.revision);
				break;
			case "void":
				await voidInvoice(tx, actor, input);
				break;
			case "run":
				await saveRun(tx, actor, input.id, input.run);
				break;
			case "issueRun":
				await issueRun(tx, actor, input.id, input.fingerprint);
				break;
			case "receipt":
				await allocateReceipt(tx, actor, input.payment);
				return settled(tx, actor, input.payment.id);
			case "deposit":
				await deposit(tx, actor, input);
				break;
			case "undeposit":
				await reverseDeposit(tx, actor, input);
				break;
			case "redate":
				await redateReceipt(tx, actor, input);
				return settled(tx, actor, input.id);
			case "assign":
				return assignPayments(tx, actor, input);
			case "reverse":
			case "returned":
				await reverseReceipt(tx, actor, input);
				break;
		}
		return "Saved.";
	});
}
