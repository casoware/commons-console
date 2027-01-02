// Application-owned integration. Reusable Email has no Observability dependency.

import type { Item } from "../features/outbound/gate.server";
import {
	createEmail,
	type EmailDelivery,
	type EmailMessage,
	type EmailOperationHook,
} from "../integrations/email/email.server";
import { EmailError } from "../integrations/email/errors.server";
import {
	getLogger,
	getMeter,
	withSpan,
} from "../integrations/observability/runtime.server";

export const observeEmail: EmailOperationHook = async (operation, work) => {
	if (
		!["send", "verify"].includes(operation.operation) ||
		!["tls", "starttls", "opportunistic"].includes(operation.security) ||
		!Number.isInteger(operation.recipientCount) ||
		operation.recipientCount < 0 ||
		operation.recipientCount > 100
	)
		throw new Error("Invalid email operation metadata");
	const start = performance.now();
	let outcome: "accepted" | "partial" | "success" | "failure" = "success";
	return withSpan(`email.${operation.operation}`, async () => {
		try {
			const result = await work();
			if (
				result &&
				typeof result === "object" &&
				"outcome" in result &&
				(result.outcome === "accepted" || result.outcome === "partial")
			)
				outcome = result.outcome;
			return result;
		} catch (error) {
			outcome = "failure";
			throw error;
		} finally {
			const attributes = {
				"app.email.operation": operation.operation,
				"app.email.outcome": outcome,
				"app.email.security": operation.security,
			};
			const meter = getMeter();
			meter.createCounter("app.email.operation.count").add(1, attributes);
			meter
				.createHistogram("app.email.operation.duration", { unit: "s" })
				.record((performance.now() - start) / 1000, attributes);
			meter
				.createHistogram("app.email.recipient.count")
				.record(operation.recipientCount, attributes);
			getLogger().info(
				{
					operation: operation.operation,
					outcome,
					security: operation.security,
					recipientCount: operation.recipientCount,
					durationMs: Math.round(performance.now() - start),
				},
				"Email operation completed",
			);
		}
	});
};
let email: ReturnType<typeof createEmail> | undefined;
export type Sent = EmailDelivery | { outcome: "held" };
// The only way out for mail of the account mail server. While mail is limited,
// a message to anyone who is not allowed stops here and is listed as held.
async function sendEmail(message: EmailMessage, item: Item): Promise<Sent> {
	const { admit } = await import("../features/outbound/gate.server");
	const recipients = [message.to, message.cc, message.bcc].flatMap((list) =>
		(list ?? []).map(({ address }) => address),
	);
	let admitted: boolean;
	try {
		admitted = await admit(recipients, message.subject, item);
	} catch {
		// Without an answer nothing is sent.
		throw new EmailError("configuration");
	}
	if (!admitted) return { outcome: "held" };
	email ??= createEmail(undefined, observeEmail);
	return email.sendEmail(message);
}
/** The mail server never took the message. Anything less clear stays open. */
export const neverTaken = (error: unknown) =>
	error instanceof EmailError &&
	([
		"configuration",
		"tls",
		"authentication",
		"message",
		"temporary-rejection",
		"permanent-rejection",
	].includes(error.code) ||
		(error.code === "connection" && error.retryable));
const application = { sendEmail };
export type ApplicationEmail = typeof application;
export const getApplicationEmail = () => application;
export function closeApplicationEmail() {
	email?.close();
	email = undefined;
}
process.once("beforeExit", closeApplicationEmail);
