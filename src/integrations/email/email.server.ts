import {
	createEmail as createEmailClient,
	type EmailConfig,
	type EmailMessage,
	type EmailOperationHook,
} from "@formless63/smtp-email";
import { resolveEmailConfig } from "./config.server";
import { EmailError } from "./errors.server";

export type {
	EmailDelivery,
	EmailMessage,
	EmailOperationHook,
} from "@formless63/smtp-email";
export {
	type EmailAddress,
	type EmailConfig,
	resolveEmailConfig,
	validateEmailConfig,
} from "./config.server";
export { EmailError, emailError } from "./errors.server";

/** One SMTP sender. Without a configuration it reads the environment on first use. */
export function createEmail(
	config?: EmailConfig,
	observe?: EmailOperationHook,
) {
	let email: ReturnType<typeof createEmailClient> | undefined;
	let closed = false;
	const ready = () => {
		if (closed) throw new EmailError("configuration");
		email ??= createEmailClient(config ?? resolveEmailConfig(), observe);
		return email;
	};
	return {
		verifyEmailTransport: async () => ready().verifyEmailTransport(),
		sendEmail: async (message: EmailMessage) => ready().sendEmail(message),
		close() {
			email?.close();
			email = undefined;
			closed = true;
		},
	};
}

let singleton: ReturnType<typeof createEmail> | undefined;
export function getEmail() {
	singleton ??= createEmail();
	return singleton;
}
export function closeEmail() {
	singleton?.close();
	singleton = undefined;
}
export const sendEmail = (message: EmailMessage) =>
	getEmail().sendEmail(message);
export const verifyEmailTransport = () => getEmail().verifyEmailTransport();
// Non-pooled SMTP closes each session; this also releases singleton state at normal exit.
process.once("beforeExit", closeEmail);
