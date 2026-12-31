import { z } from "zod";
export const payers = {
	requester: "Requester",
	owner: "Property owner",
	outside: "Other confirmed payer",
};
export const gates = {
	none: "No payment hold",
	approve: "Approval",
	delivery: "Statement delivery",
	both: "Approval and statement delivery",
};
export const feePolicy = z.strictObject({
	rate: z.int().positive(),
	units: z.uuid().nullable(),
	payer: z.enum(["requester", "owner", "outside"]),
	due: z.enum(["issue", "date"]),
	unlock: z.enum(["none", "approve", "delivery", "both"]),
});
export type Fee = z.infer<typeof feePolicy>;
export function quote(fee: Fee, answers: { field: string; value: string }[]) {
	const raw = fee.units
		? answers.find((a) => a.field === fee.units)?.value
		: "1";
	if (!raw || !/^\d{1,7}$/.test(raw)) return null;
	const units = Number(raw),
		total = units * fee.rate;
	return units > 0 && units <= 1000000 && Number.isSafeInteger(total)
		? { total, units }
		: null;
}
export function held(
	fee: Fee | null,
	settled: boolean,
	action: "approve" | "delivery",
) {
	return !!fee && !settled && (fee.unlock === action || fee.unlock === "both");
}
