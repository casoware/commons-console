import { createFileRoute } from "@tanstack/react-router";
import { receivePayment } from "#/features/payments/webhook.server";
export const Route = createFileRoute("/api/stripe")({
	server: { handlers: { POST: receivePayment } },
});
