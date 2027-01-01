import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { type Actor, requireActor } from "#/features/access/access.server";
import { AccountingError } from "#/features/accounting/setup.server";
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
import { BillingError, type Change } from "./model";
import {
	allocateReceipt,
	deposit,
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
			error:
				error instanceof BillingError || error instanceof AccountingError
					? error.message
					: "Unable to confirm the result. Review the record and your access.",
		};
	}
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
				break;
			case "deposit":
				await deposit(tx, actor, input);
				break;
			case "undeposit":
				await reverseDeposit(tx, actor, input);
				break;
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
