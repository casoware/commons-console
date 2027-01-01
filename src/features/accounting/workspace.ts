import type { getFigures } from "./figures.functions";
import type { getSetup } from "./setup.functions";

/** The pages of accounting, as their addresses name them. */
export const pages = [
	"summary",
	"bank",
	"reconcile",
	"transactions",
	"reports",
	"budgets",
	"accounts",
	"funds",
	"banks",
	"posting",
	"year",
	"close",
] as const;
export type Page = (typeof pages)[number];
/** What a page is narrowed to. All of it is in the address. */
export type Narrowed = {
	// A report, or a state of the bank lines.
	show?: string;
	account?: string;
	fund?: string;
	// A bank account.
	bank?: string;
	from?: string;
	to?: string;
};
export type Setup = Awaited<ReturnType<typeof getSetup>>;
export type Figures = Awaited<ReturnType<typeof getFigures>>;
export type PageProps = {
	setup: Setup;
	figures: Figures;
	// Part of the key of every query, so that nobody sees another's answer.
	scope: string;
	at: Narrowed;
	open: (page: Page, at?: Narrowed, record?: string) => void;
};
