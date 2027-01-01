import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { noticeKeys, possible, turned } from "../notifications/catalog";
import { change, kept, many, settingKeys } from "./model";

const source = (path: string) => readFileSync(path, "utf8");
const walk = (folder: string): string[] =>
	readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
		entry.isDirectory()
			? walk(join(folder, entry.name))
			: [join(folder, entry.name)],
	);

// What the database keeps for an account. A new column or table about a person
// fails here until somebody decides whether it is a setting. If it is one, it
// belongs in `settings`, where an administrator gets it too.
const columns = {
	settings: {
		user: ["name"],
		mail_person: ["signature"],
		personal_setting: [
			"acting_as",
			"office_id",
			"inbox_mailbox_id",
			"inbox_folder",
		],
		notice_choice: ["notice", "mailbox_id", "app", "email"],
	},
	// Not settings, or only for the person.
	rest: {
		user: [
			"id",
			"email",
			"email_verified",
			"image",
			"created_at",
			"updated_at",
			"password_by_mail",
			"two_factor_enabled",
			"last_sign_in_at",
			"closed_at",
			"closed_address",
			"closed_reason",
		],
		mail_person: [
			"user_id",
			"updated_at",
			// From before notices had one place for everything. Nothing reads them.
			"notify_new",
			"notify_assigned",
			"notify_followed",
		],
		personal_setting: ["user_id", "updated_at"],
		notice_choice: ["id", "user_id", "updated_at"],
	},
} as const;
// Everything else that belongs to an account: credentials, rights and records.
const records = [
	"access_grant",
	"account",
	"account_address_change",
	"authorization_assignment",
	"delegation",
	"document_access",
	"form_alert",
	"form_event",
	"form_submission",
	"home_invitation",
	"mail_read",
	"mail_search",
	"matter_party",
	"office_term",
	"payment_attempt",
	"payment_mandate",
	"recovery_contact",
	"session",
	"two_factor",
	"vendor_conflict",
	"voting_authority",
	"voting_delegate",
];

it("knows for every column about an account whether it is a setting", () => {
	const tables = Object.values(schema).flatMap((table) =>
		is(table, PgTable) ? [getTableConfig(table)] : [],
	);
	const own = Object.keys(columns.settings) as (keyof typeof columns.rest)[];
	expect(
		[
			...new Set(
				tables
					.filter((t) => t.columns.some((c) => c.name === "user_id"))
					.map((t) => t.name),
			),
		].sort(),
	).toEqual([...records, ...own.filter((name) => name !== "user")].sort());
	for (const name of own)
		expect(
			tables
				.find((t) => t.name === name)
				?.columns.map((c) => c.name)
				.sort(),
			name,
		).toEqual([...columns.settings[name], ...columns.rest[name]].sort());
});

it("offers on the account screen only shared settings and what is kept", () => {
	const screen = source("src/routes/app.security.tsx");
	// Every section is a block that names its reason in `kept`.
	const blocks = [...screen.matchAll(/<Block of="(\w+)">/g)].map(([, k]) => k);
	expect(blocks.sort()).toEqual(Object.keys(kept).sort());
	expect(screen.match(/<h2/g)).toHaveLength(1);
	expect(screen).toContain("<PersonalSettings only={personal[view]} />");
	// Each shared setting stands in one of the parts.
	const parts = screen.match(/const personal[^;]*;/)?.[0];
	for (const key of settingKeys) expect(parts).toContain(`"${key}"`);
	expect(source("src/routes/app.accounts.tsx")).toContain(
		"<PersonalSettings userId={",
	);
	expect(settingKeys.filter((key) => key in kept)).toEqual([]);
});

it("takes nothing but the settings", () => {
	for (const key of [
		...Object.keys(kept),
		"email",
		"newPassword",
		"secret",
		"backupCodes",
		"twoFactorEnabled",
		"ballot",
		"consent",
		"proxy",
		"choices",
	]) {
		expect(change.safeParse({ name: "Ann", [key]: "x" }).success, key).toBe(
			false,
		);
		expect(
			many.safeParse({ userIds: ["a"], change: { kind: key } }).success,
			key,
		).toBe(false);
	}
	expect(change.safeParse({}).success).toBe(false);
	for (const name of ["", " ", "a\nb", "<b>Ann</b>", "x".repeat(121)])
		expect(change.safeParse({ name }).success, name).toBe(false);
});

it("starts every new account with the defaults", () => {
	const makers = walk("src").filter(
		(path) =>
			/\.server\.ts$/.test(path) && /\.insert\(user\)/.test(source(path)),
	);
	expect(makers.length).toBeGreaterThan(0);
	for (const path of makers)
		expect(source(path), path).toContain("startNotices(");
});

it("never offers an email without the notice it copies", () => {
	for (const key of noticeKeys) {
		const off = { app: false, email: false };
		const on = turned(key, off, "email", true);
		expect(possible(key, on)).toEqual(on);
		expect(turned(key, on, "app", false).app).toBe(false);
	}
	const on = turned("mail.new", { app: false, email: false }, "email", true);
	expect(on).toEqual({ app: true, email: true });
	expect(turned("mail.new", on, "app", false)).toEqual({
		app: false,
		email: false,
	});
});
