import { z } from "zod";
import { communicationLimit } from "../properties/communication";

export const channels = ["Email", "Postal mail", "Portal"] as const;
export const logoLimit = 256 * 1024;
const date = z.union([z.iso.date(), z.literal("")]);
const address = z.string().trim().max(500);
export const settings = z
	.strictObject({
		revision: z.int().nonnegative(),
		legalName: z.string().trim().min(1, "Enter the legal name.").max(240),
		displayName: z.string().trim().min(1, "Enter the display name.").max(120),
		timezone: z
			.string()
			.trim()
			.max(80)
			.refine((value) => {
				try {
					return (
						value === "UTC" ||
						(value.includes("/") &&
							!!new Intl.DateTimeFormat("en-US", {
								timeZone: value,
							}).resolvedOptions().timeZone)
					);
				} catch {
					return false;
				}
			}, "Enter a valid time zone such as America/New_York."),
		contactAddress: address,
		remittanceAddress: address,
		contactEmail: z.union([z.email().max(254), z.literal("")]),
		officerDirectory: z.string().trim().max(2000),
		fiscalEnd: z
			.string()
			.trim()
			.refine(
				(v) => !v || z.iso.date().safeParse(`2001-${v}`).success,
				"Enter fiscal year end as MM-DD or leave it blank.",
			),
		assessment: z
			.string()
			.trim()
			.refine(
				(v) =>
					!v ||
					(/^\d{1,8}(\.\d{1,2})?$/.test(v) &&
						toCents(v) > 0 &&
						toCents(v) <= 2147483647),
				"Enter a positive USD amount with up to two decimal places.",
			),
		issueDate: date,
		dueDate: date,
		noticeChannels: z
			.array(z.enum(channels))
			.max(channels.length)
			.refine((xs) => new Set(xs).size === xs.length),
		// Beside the choice about electronic communication. Empty brings back the
		// wording that comes with the application.
		communicationText: z
			.string()
			.transform((text) => text.replace(/\r\n?/g, "\n").trim())
			.pipe(z.string().max(communicationLimit)),
		logo: z.union([
			z.literal("keep"),
			z.literal("remove"),
			z.base64().max(4 * Math.ceil(logoLimit / 3)),
		]),
	})
	.refine(
		(v) => !v.issueDate || !v.dueDate || v.issueDate <= v.dueDate,
		"The due date cannot precede the issue date.",
	);
export type SettingsInput = z.infer<typeof settings>;
export function toCents(value: string) {
	const [dollars, cents = ""] = value.split(".");
	return Number(dollars) * 100 + Number(cents.padEnd(2, "0"));
}
