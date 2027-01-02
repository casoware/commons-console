import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { ComponentType } from "react";
import { Section, useWaiting } from "#/components/section";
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
import { pageIn, useOpenRecord } from "#/features/references/record";
import { Close } from "#/features/reports/close-view";
import { Reconcile } from "#/features/reports/reconcile-view";
import { Reports } from "#/features/reports/reports-view";

// What a page is narrowed to. Accounts, funds and banks go by their codes, which
// may look like numbers.
const code = /^[A-Z0-9][A-Z0-9.-]{0,19}$/;
const day = /^\d{4}-\d\d-\d\d$/;
const narrowed = {
	// A report can have what it is compared with behind it.
	show: /^[a-z]{1,20}(\.[a-z]{1,10}){0,2}$/,
	account: code,
	fund: code,
	bank: code,
	from: day,
	to: day,
};
export const Route = createFileRoute("/app/accounting")({
	component: Accounting,
	staticData: { section: true },
	validateSearch: (
		params: Record<string, unknown>,
	): Narrowed & { section?: Page } => ({
		section: pages.find((name) => name === params.section),
		...Object.fromEntries(
			Object.entries(narrowed).flatMap(([key, form]) => {
				const value = String(params[key] ?? "");
				return form.test(value) ? [[key, value]] : [];
			}),
		),
	}),
});

const views: Record<Page, ComponentType<PageProps>> = {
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
		pageIn(pages, section, record) ??
		(setup.data && !setup.data.accounts.length ? "accounts" : "summary");
	const View = views[page];
	const open: PageProps["open"] = (to, next) =>
		void navigate({
			to: "/app/accounting",
			search: { section: to, ...next },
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
						key={page}
						setup={setup.data}
						figures={figures.data}
						scope={scope}
						at={at}
						open={open}
					/>
				)}
			</div>
		</Section>
	);
}
