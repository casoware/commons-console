import { IconCircle, IconCircleCheck } from "@tabler/icons-react";
import { total } from "#/features/billing/model";
import { postingGaps, usesOf } from "./posting";
import type { PageProps } from "./workspace";

/** What each fund still lacks before the application can post for it. */
export const lacking = ({ setup, figures }: PageProps, online = false) =>
	setup.funds
		.filter((fund) => fund.active)
		.map((fund) => ({
			fund,
			gaps: postingGaps(
				setup.mappings.filter((row) => row.fundId === fund.id),
				usesOf(fund, setup.funds, figures.uses),
				online,
			),
		}));

/**
 * What has to be there before the books work, and what is still missing. It is
 * gone once nothing is.
 */
export function StillMissing(props: PageProps) {
	const { setup, figures, open } = props;
	if (!setup.settings.editable) return null;
	const gaps = lacking(props);
	const missing = total(gaps.map((row) => row.gaps.size));
	const begun = figures.banks.some(
		(bank) =>
			bank.zeroOpeningOn ||
			figures.balances.some((row) => row.accountId === bank.accountId),
	);
	const steps = [
		{
			what: "Chart of accounts",
			left: setup.accounts.length
				? ""
				: "Start with a standard chart, or add your own accounts",
			go: () => open("accounts"),
		},
		{
			what: "Funds",
			left: setup.funds.length
				? ""
				: "Most associations have an operating and a reserve fund",
			go: () => open("funds"),
		},
		{
			what: "Bank accounts",
			left: figures.banks.length ? "" : "One for each account at the bank",
			go: () => open("banks"),
		},
		{
			what: "Automatic posting",
			left:
				missing || !setup.funds.length
					? gaps
							.filter((row) => row.gaps.size)
							.map(
								({ fund, gaps }) =>
									`${gaps.size} ${gaps.size === 1 ? "account" : "accounts"} to choose for ${fund.name}`,
							)
							.join(", ") || "Needs accounts and funds first"
					: "",
			go: () => open("posting", { show: "fill" }),
		},
		{
			what: "Opening balances",
			left: begun ? "" : "What each account held on the day the books start",
			go: () => open("transactions", { show: "opening" }),
		},
	];
	const left = steps.filter((step) => step.left);
	if (!left.length) return null;
	return (
		<section className="space-y-2" aria-label="Set up the books">
			<h2 className="text-base font-semibold">
				Set up the books{" "}
				<span className="font-normal text-muted-foreground tabular-nums">
					{steps.length - left.length} of {steps.length} done
				</span>
			</h2>
			<ol className="divide-y border-y">
				{steps.map((step) => {
					const Mark = step.left ? IconCircle : IconCircleCheck;
					return (
						<li key={step.what} className="flex items-start gap-2 py-1.5">
							<Mark
								size={18}
								aria-hidden
								className={`mt-0.5 shrink-0 ${step.left ? "text-muted-foreground" : "text-primary"}`}
							/>
							<div className="min-w-0 flex-1 sm:flex sm:gap-3">
								{step.left ? (
									<button
										type="button"
										className="text-left font-medium underline underline-offset-4 sm:w-40 sm:shrink-0"
										onClick={step.go}
									>
										{step.what}
									</button>
								) : (
									<span className="text-muted-foreground sm:w-40">
										{step.what}
										<span className="sr-only">, done</span>
									</span>
								)}
								{step.left && (
									<span className="block text-muted-foreground">
										{step.left}
									</span>
								)}
							</div>
						</li>
					);
				})}
			</ol>
		</section>
	);
}
