import { excerpt } from "../features/site/excerpt";
import { mailName, sentBy } from "../features/site/name.server";
import { EmailError } from "../integrations/email/errors.server";
import type { NotificationAdapter } from "../integrations/notifications/jobs.server";
import { NotificationError } from "../integrations/notifications/validation";
import type { ApplicationEmail } from "./email.server";
/** What goes out by email: the reminder, and who sent it why. */
export async function signed(
	database: Parameters<typeof mailName>[0],
	{ title, body, type }: { title: string; body: string; type?: string },
) {
	const name = await mailName(database);
	return {
		subject: excerpt(`${title} · ${name}`, 200),
		text: [
			body,
			sentBy(
				name,
				type === "homes.decision"
					? "you asked the association for this"
					: "you hold an office or a right that this concerns",
			),
		].join("\n\n"),
	};
}
/** Optional application-owned adapter; all SMTP and one-attempt semantics stay in Email. */
export function notificationEmailAdapter(options: {
	resolveEmail(
		recipientId: string,
		signal: AbortSignal,
	): Promise<string | null>;
	// Adds who sent it to what the application recorded.
	compose?(notification: {
		title: string;
		body: string;
		type: string;
	}): Promise<{ subject: string; text: string }>;
	email(): ApplicationEmail;
}): NotificationAdapter {
	return async (notification, { signal }) => {
		if (signal.aborted) return { outcome: "permanent", category: "rejected" };
		let address: string | null;
		let content: { subject: string; text: string };
		try {
			content = (await options.compose?.(notification)) ?? {
				subject: notification.title,
				text: notification.body,
			};
			address = await options.resolveEmail(notification.recipientId, signal);
		} catch (error) {
			// Resolution cannot have delivered: preserve only explicitly safe transient failures.
			if (error instanceof NotificationError) throw error;
			throw new NotificationError("unavailable", false);
		}
		if (signal.aborted) return { outcome: "permanent", category: "rejected" };
		if (!address) return { outcome: "permanent", category: "not-found" };
		try {
			const email = options.email();
			if (signal.aborted) return { outcome: "permanent", category: "rejected" };
			const result = await email.sendEmail(
				{ to: [{ address }], ...content },
				{ kind: "notification", ref: notification.id },
			);
			if (result.outcome === "held")
				return { outcome: "permanent", category: "disabled" };
			return {
				outcome:
					result.outcome === "accepted"
						? "delivered"
						: result.outcome === "partial"
							? "partial"
							: "permanent",
			};
		} catch (error) {
			if (error instanceof EmailError) {
				// Typed retryability identifies proven-safe pre-send/SMTP rejection failures.
				if (
					error.retryable &&
					["connection", "temporary-rejection"].includes(error.code)
				)
					throw new NotificationError("unavailable", true);
				// Timeout, reset/connection loss and unknown acceptance stay terminal.
				if (["timeout", "connection", "unknown"].includes(error.code))
					return { outcome: "ambiguous" };
				throw new NotificationError("unavailable", false);
			}
			return { outcome: "ambiguous" };
		}
	};
}
