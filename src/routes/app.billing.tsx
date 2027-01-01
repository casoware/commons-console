import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { button, primary } from "#/features/accounting/style";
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
	validateSearch: (p: Record<string, unknown>) => ({
		processor: p.processor === 1,
		payments: p.payments === 1,
	}),
});
const tabs = {
	Invoices,
	"New draft": NewDraft,
	Assessments: Runs,
	Payments,
	Deposits,
	Processor,
	Collections,
	Settings: Policies,
};
function Billing() {
	const { user, access } = Route.useRouteContext();
	const query = useQuery({
		queryKey: ["billing", user.id, access.officeId],
		queryFn: () => getBilling(),
		retry: false,
		gcTime: 0,
	});
	const search = Route.useSearch();
	const [tab, setTab] = useState<keyof typeof tabs>(
		search.processor ? "Processor" : search.payments ? "Payments" : "Invoices",
	);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [message, setMessage] = useState("");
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
		)
			setTab("Invoices");
		return ok;
	};
	const deliver: Screen["deliver"] = (data) =>
		submit(() => sendBilling({ data }));
	const allowed = (key: keyof typeof tabs) =>
		key === "Settings"
			? books.access.correct
			: key === "New draft" || key === "Assessments"
				? books.access.post
				: true;
	const Page = tabs[tab];
	return (
		<section className="min-w-0 space-y-4 text-sm">
			<h1 className="text-3xl font-semibold tracking-tight">Billing</h1>
			<fieldset disabled={busy} className="min-w-0 space-y-4">
				<div className="flex flex-wrap gap-2">
					{(Object.keys(tabs) as (keyof typeof tabs)[])
						.filter(allowed)
						.map((key) => (
							<button
								key={key}
								type="button"
								aria-pressed={key === tab}
								className={key === tab ? primary : button}
								onClick={() => {
									setError("");
									setMessage("");
									setTab(key);
								}}
							>
								{key}
							</button>
						))}
				</div>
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
				{!books.settings && tab !== "Settings" && (
					<p>
						Configure billing settings before issuing invoices or recording
						payments.
					</p>
				)}
				{allowed(tab) && (
					<Page key={tab} books={books} save={save} deliver={deliver} />
				)}
			</fieldset>
		</section>
	);
}
