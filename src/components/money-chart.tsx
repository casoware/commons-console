// The chart of a screen about money. It is drawn after the page, which does not
// wait for it.
import { type ComponentProps, lazy, Suspense } from "react";
import { formatAmount } from "#/features/accounting/journal";

type Charts = typeof import("#/integrations/charts/Chart");
const Chart = lazy(() =>
	import("#/integrations/charts/Chart").then((m) => ({ default: m.Chart })),
);
const compact = new Intl.NumberFormat("en-US", {
	style: "currency",
	currency: "USD",
	notation: "compact",
	maximumFractionDigits: 1,
});
// Values are cents.
const money = {
	format: (cents: number) => formatAmount(cents),
	tick: (cents: number) => compact.format(cents / 100),
};
export function MoneyChart({
	height = 220,
	...props
}: ComponentProps<Charts["Chart"]>) {
	return (
		<Suspense fallback={<div style={{ height }} />}>
			<Chart {...money} {...props} height={height} />
		</Suspense>
	);
}
/** A month on the axis, with its year where a chart shows more than one. */
export const monthName = (day: string, years = false) =>
	new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
		timeZone: "UTC",
		month: "short",
	}) + (years ? ` ’${day.slice(2, 4)}` : "");
