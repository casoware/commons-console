import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { ComponentType } from "react";
import { Section, useOpenRecord, useWaiting } from "#/components/section";
import { BankReview } from "#/features/accounting/bank-view";
import { Banks } from "#/features/accounting/banks-view";
import { Budgets } from "#/features/accounting/budget-view";
import { Chart } from "#/features/accounting/chart-view";
import { getFigures } from "#/features/accounting/figures.functions";
import { books, Failed, loading } from "#/features/accounting/parts";
import { Posting } from "#/features/accounting/posting-view";
import { getSetup } from "#/features/accounting/setup.functions";
import { Summary } from "#/features/accounting/summary-view";
import { Transactions } from "#/features/accounting/transactions-view";
import {
	type Narrowed,
	type Page,
	type PageProps,
	pages,
} from "#/features/accounting/workspace";
import { FiscalYears } from "#/features/accounting/year-view";
import { Close } from "#/features/reports/close-view";
import { Reconcile } from "#/features/reports/reconcile-view";
import { Reports } from "#/features/reports/reports-view";

const narrowed = ["show", "account", "fund", "bank", "from", "to"] as const;
export const Route = createFileRoute("/app/accounting")({
	component: Accounting,
	staticData: { section: true },
	validateSearch: (
		params: Record<string, unknown>,
	): Narrowed & { section?: Page } => ({
		section: pages.find((name) => name === params.section),
		// What the page is narrowed to. Accounts and funds go by their codes,
		// which may look like numbers.
		...Object.fromEntries(
			narrowed.flatMap((key) => {
				const value = params[key];
				return typeof value === "string" || typeof value === "number"
					? [[key, String(value).slice(0, 80)]]
					: [];
			}),
		),
	}),
});

const views: Record<Page, ComponentType<PageProps & { record?: string }>> = {
	summary: Summary,
	bank: BankReview,
	reconcile: Reconcile,
	transactions: Transactions,
	reports: Reports,
	budgets: Budgets,
	accounts: (props) => <Chart {...props} entity="account" />,
	funds: (props) => <Chart {...props} entity="fund" />,
	banks: Banks,
	posting: Posting,
	year: FiscalYears,
	close: Close,
};
function Accounting() {
	const { user, access } = Route.useRouteContext();
	const { section, ...at } = Route.useSearch();
	const navigate = useNavigate();
	const record = useOpenRecord();
	const waiting = useWaiting();
	const scope = `${user.id}/${access.officeId}`;
	const setup = useQuery({
		queryKey: [books, "setup", scope],
		queryFn: () => getSetup(),
		retry: false,
	});
	const figures = useQuery({
		queryKey: [books, "figures", scope],
		queryFn: () => getFigures(),
		retry: false,
	});
	// Before there are accounts, the section opens on setting them up.
	const page =
		section ??
		(setup.data && !setup.data.accounts.length ? "accounts" : "summary");
	const View = views[page];
	const open: PageProps["open"] = (to, next, record) =>
		void navigate({
			to: "/app/accounting",
			search: { section: to, ...next },
			state: { record },
		});
	return (
		<Section
			at={page}
			counts={{ bank: waiting }}
			countLabel="bank lines to review"
		>
			<div className="space-y-4 text-sm">
				{setup.isError || figures.isError ? (
					<Failed error={setup.error ?? figures.error} />
				) : setup.isPending || figures.isPending ? (
					loading
				) : (
					<View
						// Each page starts anew. So does one that another record opens.
						key={`${page}/${record ?? ""}`}
						setup={setup.data}
						figures={figures.data}
						scope={scope}
						at={at}
						open={open}
						record={record}
					/>
				)}
			</div>
		</Section>
	);
}
