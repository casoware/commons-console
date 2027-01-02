import { useQuery } from "@tanstack/react-query";
import {
	createFileRoute,
	useNavigate,
	useRouter,
} from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { SaidContext } from "#/components/dialog";
import { PageHeader, Section } from "#/components/section";
import {
	getBilling,
	saveBilling,
	sendBilling,
} from "#/features/billing/billing.functions";
import type { Screen } from "#/features/billing/controls";
import { Cycles } from "#/features/billing/cycles-view";
import {
	Drafts,
	Invoices,
	Policies,
	Runs,
} from "#/features/billing/invoice-view";
import { issueAction } from "#/features/billing/model";
import { Deposits, Payments } from "#/features/billing/payment-view";
import {
	type At,
	Receivables,
	readAt,
} from "#/features/billing/receivables-view";
import { heldText } from "#/features/outbound/model";
import { Collections } from "#/features/payments/collections-view";
import { Processor } from "#/features/payments/processor-view";
import { pageIn, useOpenRecord } from "#/features/references/record";

export const Route = createFileRoute("/app/billing")({
	component: Billing,
	staticData: { section: true },
	validateSearch: (
		params: Record<string, unknown>,
	): { view?: View | "receivables" } & At => ({
		view: pages.find((name) => name === params.view),
		...readAt(params),
	}),
});
// The pages that show records from the books. What is owed reads its own.
const views = {
	invoices: Invoices,
	draft: Drafts,
	assessments: Runs,
	payments: Payments,
	deposits: Deposits,
	cycles: Cycles,
	processor: Processor,
	collections: Collections,
	settings: Policies,
};
type View = keyof typeof views;
const pages = ["receivables", ...(Object.keys(views) as View[])] as const;
type Page = (typeof pages)[number];
function Billing() {
	const view =
		pageIn(pages, Route.useSearch().view, useOpenRecord()) ?? "receivables";
	return (
		// Every invoice there is stands behind what is owed, not in the menu.
		<Section at={view === "invoices" ? "receivables" : view}>
			<Books view={view} />
		</Section>
	);
}
function Books({ view }: { view: Page }) {
	const { user, access } = Route.useRouteContext();
	const navigate = useNavigate();
	const router = useRouter();
	const { view: _view, ...at } = Route.useSearch();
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
	const scope = `${user.id} ${access.officeId}`;
	if (view === "receivables")
		return (
			<div className="min-w-0 space-y-4 text-sm">
				{message && <p role="status">{message}</p>}
				<Receivables
					books={books ?? undefined}
					scope={scope}
					at={at}
					go={(next) =>
						void navigate({
							to: "/app/billing",
							search: next,
							resetScroll: false,
						})
					}
				/>
			</div>
		);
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
		const { action } = parsed.data;
		if (ok && (action === "draft" || action === "issueRun")) {
			moved.current = true;
			// What was issued counts as owed. A draft waits with the others.
			await navigate({
				to: "/app/billing",
				search: action === "draft" ? { view: "draft" } : {},
			});
		}
		// An issued draft is on the page of the invoices from now on.
		if (ok && action === "issue") {
			moved.current = true;
			await router.invalidate();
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
		<SaidContext value={error || message}>
			<div className="min-w-0 space-y-4 text-sm">
				{!allowed && <PageHeader />}
				<fieldset disabled={busy} className="min-w-0 space-y-4">
					{error && (
						<p
							role="alert"
							className="sticky top-(--below-bar) z-10 block border-l-4 border-destructive bg-background px-3 py-1.5 text-destructive"
						>
							{error}
						</p>
					)}
					<p
						role="status"
						className="sticky top-(--below-bar) z-10 block border-l-4 border-primary bg-background px-3 py-1.5 empty:hidden"
					>
						{busy ? "Working…" : message}
					</p>
					{!books.settings && view !== "settings" && (
						<p>
							Configure billing settings before issuing invoices or recording
							payments.
						</p>
					)}
					{allowed ? (
						<Page key={view} books={books} save={save} deliver={deliver} />
					) : (
						<p>Your office cannot open this.</p>
					)}
				</fieldset>
			</div>
		</SaidContext>
	);
}
