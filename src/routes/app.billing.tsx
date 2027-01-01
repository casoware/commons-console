import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { PageHeader, Section } from "#/components/section";
import {
	getBilling,
	saveBilling,
	sendBilling,
} from "#/features/billing/billing.functions";
import type { Screen } from "#/features/billing/controls";
import {
	Invoices,
	NewDraft,
	Policies,
	Runs,
} from "#/features/billing/invoice-view";
import { issueAction } from "#/features/billing/model";
import { Deposits, Payments } from "#/features/billing/payment-view";
import { heldText } from "#/features/outbound/model";
import { Collections } from "#/features/payments/collections-view";
import { Processor } from "#/features/payments/processor-view";

export const Route = createFileRoute("/app/billing")({
	component: Billing,
	staticData: { section: true },
	validateSearch: (
		params: Record<string, unknown>,
	): { view?: View; invoice?: string } => ({
		view:
			names.find((name) => name === params.view) ??
			// The addresses earlier links used.
			(params.processor === 1
				? "processor"
				: params.payments === 1
					? "payments"
					: undefined),
		invoice: typeof params.invoice === "string" ? params.invoice : undefined,
	}),
});
const views = {
	invoices: Invoices,
	draft: NewDraft,
	assessments: Runs,
	payments: Payments,
	deposits: Deposits,
	processor: Processor,
	collections: Collections,
	settings: Policies,
};
type View = keyof typeof views;
const names = Object.keys(views) as View[];
function Billing() {
	const { view = "invoices", invoice } = Route.useSearch();
	return (
		<Section at={view}>
			<Books view={view} invoice={invoice} />
		</Section>
	);
}
function Books({ view, invoice }: { view: View; invoice?: string }) {
	const { user, access } = Route.useRouteContext();
	const navigate = useNavigate();
	const query = useQuery({
		queryKey: ["billing", user.id, access.officeId],
		queryFn: () => getBilling(),
		retry: false,
		gcTime: 0,
	});
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [message, setMessage] = useState("");
	// What was said about the last change stays when it leads to another view.
	const moved = useRef(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: it belongs to the view that was open
	useEffect(() => {
		if (!moved.current) {
			setError("");
			setMessage("");
		}
		moved.current = false;
	}, [view]);
	const books = query.data?.result;
	if (query.isPending) return <p role="status">Loading billing…</p>;
	if (query.isError || !books)
		return (
			<p role="alert">
				{query.data?.error ??
					query.error?.message ??
					"Billing did not load. Refresh to try again."}
			</p>
		);
	async function submit(
		work: () => Promise<{ error: string | null; result: string | null }>,
	) {
		setBusy(true);
		setError("");
		setMessage("");
		try {
			const reply = await work();
			if (reply.error) {
				setError(reply.error);
				return false;
			}
			setMessage(
				reply.result === "uncertain"
					? "Delivery uncertain. Check the recipient’s delivery history before resending."
					: reply.result === "restricted"
						? heldText
						: (reply.result ?? "Saved."),
			);
			await query.refetch();
			return true;
		} catch {
			setError("Check the record before trying again.");
			return false;
		} finally {
			setBusy(false);
		}
	}
	const save: Screen["save"] = async (input) => {
		const parsed = issueAction.safeParse(input);
		if (!parsed.success) {
			setError(
				"Check the required fields, dates, amounts and approval details.",
			);
			return false;
		}
		const ok = await submit(() => saveBilling({ data: parsed.data }));
		if (
			ok &&
			(parsed.data.action === "draft" || parsed.data.action === "issueRun")
		) {
			moved.current = true;
			await navigate({ to: "/app/billing", search: { view: "invoices" } });
		}
		return ok;
	};
	const deliver: Screen["deliver"] = (data) =>
		submit(() => sendBilling({ data }));
	const allowed =
		view === "settings"
			? books.access.correct
			: view === "draft" || view === "assessments"
				? books.access.post
				: true;
	const Page = views[view];
	return (
		<div className="min-w-0 space-y-4 text-sm">
			<PageHeader />
			<fieldset disabled={busy} className="min-w-0 space-y-4">
				<div className="sticky top-(--below-bar) z-10 rounded-lg bg-background">
					{error && (
						<p role="alert" className="border-l-4 border-destructive p-2">
							{error}
						</p>
					)}
					<p role="status" className="empty:hidden p-2">
						{busy ? "Working…" : message}
					</p>
				</div>
				{!books.settings && view !== "settings" && (
					<p>
						Configure billing settings before issuing invoices or recording
						payments.
					</p>
				)}
				{allowed ? (
					<Page
						key={view}
						books={books}
						save={save}
						deliver={deliver}
						linked={invoice}
					/>
				) : (
					<p>Your office cannot open this.</p>
				)}
			</fieldset>
		</div>
	);
}
