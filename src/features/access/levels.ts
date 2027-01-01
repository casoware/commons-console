import type { Action } from "./permissions";

// Two levels of administration. The superuser does everything: offices, rights,
// security, the mail restriction, recovery and the settings of the installation.
// An Administrator helps people with their accounts and nothing else.
export type Level = "superuser" | "administrator";
export const levelNames: Record<Level, string> = {
	superuser: "Superuser",
	administrator: "Administrator",
};

/** What the preset “Administrator” gives to a person. Nobody edits it. */
export const administratorRights = [
	"accounts.view",
	"accounts.invite",
	"accounts.reset",
	"accounts.address",
	"accounts.sessions",
	"accounts.close",
	"accounts.settings",
] as const satisfies Action[];
export type Help =
	(typeof administratorRights)[number] extends `accounts.${infer Name}`
		? Name
		: never;
