import { formatAmount } from "../accounting/journal";

// One approval right the reader may use, with the limit set for it. An office
// or a person without a limit cannot approve anything yet.
export type Standing = {
	office: string | null;
	maximum: number | null;
	allowPreparer: boolean;
	enabled: boolean;
};
const names = (rules: Standing[]) =>
	new Intl.ListFormat("en").format([
		...new Set(rules.map((rule) => rule.office ?? "your account")),
	]);

/**
 * What stands between this person and a decision on this bill, in words they
 * can act on. Null when nothing does. The server decides with its own query
 * and uses this only to explain a refusal.
 */
export function approvalProblem(
	bill: {
		cents: number;
		claimed: boolean;
		conflict: boolean;
		prepared: boolean;
	},
	standing: Standing[],
) {
	if (bill.claimed)
		return "This pays you back, so somebody else has to decide it.";
	if (bill.conflict)
		return "You have a recorded conflict with this payee, so somebody else has to decide it.";
	const limits = standing.filter((rule) => rule.enabled);
	if (!limits.length)
		return standing.length
			? `No approval limit is set for ${names(standing)}. An administrator sets one under Vendors, Authority.`
			: "Approving needs the right to approve under accounting.";
	const open = limits.filter((rule) => !bill.prepared || rule.allowPreparer);
	if (!open.length)
		return "You entered this bill, so somebody else has to approve it. An administrator can allow one person to do both under Vendors, Authority.";
	const highest = open.some((rule) => rule.maximum === null)
		? null
		: Math.max(...open.map((rule) => rule.maximum ?? 0));
	if (highest !== null && highest < bill.cents)
		return `This is ${formatAmount(bill.cents)}. Your approval limit is ${formatAmount(highest)}${bill.prepared && limits.length > open.length ? " for a bill you entered" : ""}.`;
	return null;
}
