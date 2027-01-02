import type { Setup } from "./workspace";

// What the accounts hold that other records post to, and where it is recorded.
const places = {
	receivables: "Invoices and payments of owners are recorded under Billing.",
	unapplied: "Invoices and payments of owners are recorded under Billing.",
	payables: "Bills and their payments are recorded under Vendors.",
} as const;
type Control = keyof typeof places;
const isControl = (purpose: string): purpose is Control => purpose in places;

/**
 * Says what an entry by hand does to an account that invoices or bills explain.
 * It can be posted all the same, and the report Control accounts lists it.
 */
export function ControlNotice({
	setup,
	lines,
}: {
	setup: Pick<Setup, "accounts" | "mappings">;
	lines: { accountId: string; fundId: string }[];
}) {
	const found = setup.mappings.flatMap(({ purpose, accountId, fundId }) =>
		isControl(purpose) &&
		lines.some((row) => row.accountId === accountId && row.fundId === fundId)
			? [{ purpose, accountId }]
			: [],
	);
	if (!found.length) return null;
	const names = [...new Set(found.map((row) => row.accountId))].map((id) => {
		const account = setup.accounts.find((row) => row.id === id);
		return `${account?.code} · ${account?.name}`;
	});
	const where = [...new Set(found.map((row) => places[row.purpose]))];
	return (
		<p role="status" className="border-l-4 border-destructive px-3 py-1">
			{names.join(" and ")} {names.length === 1 ? "has" : "have"} to equal the
			open invoices or bills. {where.join(" ")} This entry makes them differ
			unless it corrects a difference. It is listed under Reports, Control
			accounts.
		</p>
	);
}
