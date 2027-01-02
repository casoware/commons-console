// A disposable database and one operator for the migration tests.
import { randomUUID } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, getTableColumns, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { PgTable } from "drizzle-orm/pg-core";
import type pg from "pg";
import { afterAll, beforeAll } from "vitest";
import * as schema from "#/db/schema";
import { scratchDatabase } from "#/db/testing";
import { env } from "#/env";
import { createPrivateFiles } from "#/lib/private-files.server";
import { sourceStore } from "./files.server";
import { migrateHistory } from "./history.server";
import { historyAction, type Options } from "./history-model";
import { type Edit, edit, type Layout } from "./input";
import { loadMigration, updateMigration } from "./preview.server";

// An upgrade test writes its earlier records with the code of today, which
// reads and writes every column of a table. Adds those that a later migration
// brings, here to an account, and returns what removes them before it runs.
export const borrowAccountColumns = (pool: pg.Pool) =>
	borrowColumns(pool, schema.user);
export async function borrowColumns(pool: pg.Pool, table: PgTable) {
	const name = getTableName(table);
	const { rows } = await pool.query<{ name: string }>(
		"select column_name as name from information_schema.columns where table_schema='public' and table_name=$1",
		[name],
	);
	const missing = Object.values(getTableColumns(table)).filter(
		(column) => !rows.some((row) => row.name === column.name),
	);
	for (const column of missing)
		await pool.query(
			`alter table "${name}" add column "${column.name}" ${column.getSQLType()}`,
		);
	return async () => {
		for (const column of missing)
			await pool.query(`alter table "${name}" drop column "${column.name}"`);
	};
}
// The schema as it was before the migration with this ending.
async function migrateUntil(pool: pg.Pool, before: string) {
	const folder = await mkdtemp(join(tmpdir(), "migrations-"));
	try {
		await cp("drizzle", folder, { recursive: true });
		const path = join(folder, "meta/_journal.json");
		const journal = JSON.parse(await readFile(path, "utf8"));
		const target = journal.entries.findIndex((entry: { tag: string }) =>
			entry.tag.endsWith(before),
		);
		if (target < 1) throw new Error(`No migration ${before}`);
		journal.entries = journal.entries.slice(0, target);
		await writeFile(path, JSON.stringify(journal));
		await migrate(drizzle(pool), { migrationsFolder: folder });
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}
// Running every migration takes longer than most tests, so a file does it once
// and each test gets a copy of the result. Call this at the top of the file: the
// hooks belong to the file that calls it. An upgrade test names the ending of a
// migration, and its copies stand before that one. The operator of the kit is not
// the superuser. A file whose tests add homes asks for that with `more`.
export function associations(before?: string, more: string[] = []) {
	const template = scratchDatabase("sources");
	beforeAll(async () => {
		await template.create();
		try {
			if (before) await migrateUntil(template.pool, before);
			else
				await migrate(drizzle(template.pool), { migrationsFolder: "drizzle" });
		} finally {
			await template.close();
		}
		// Dropping a database waits until the server has written everything to disk,
		// here the tables of all migrations. Without this the first test of the file
		// would wait for it when it drops its copy.
		const spare = scratchDatabase("sources_spare");
		await spare.create();
		await spare.drop();
	}, 30000);
	afterAll(template.drop);
	return (work: Work) => association(work, before, template.name, more);
}

type Work = (kit: Awaited<ReturnType<typeof prepare>>) => Promise<void>;
async function association(
	work: Work,
	before?: string,
	template?: string,
	more: string[] = [],
) {
	const scratch = scratchDatabase("sources");
	const root = await mkdtemp(join(tmpdir(), "sources-"));
	try {
		await scratch.create(template);
		await work(await prepare(scratch.pool, root, before, template, more));
	} finally {
		try {
			await scratch.drop();
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	}
}

async function prepare(
	pool: pg.Pool,
	root: string,
	before?: string,
	template?: string,
	more: string[] = [],
) {
	const db = drizzle(pool, { schema });
	let giveBack = async () => {};
	const upgrade = async () => {
		await giveBack();
		await migrate(db, { migrationsFolder: "drizzle" });
	};
	if (before) {
		if (!template) await migrateUntil(pool, before);
		const borrowed = [
			await borrowAccountColumns(pool),
			await borrowColumns(pool, schema.session),
			await borrowColumns(pool, schema.accessGrants),
			await borrowColumns(pool, schema.officeTerms),
			await borrowColumns(pool, schema.propertyRelationships),
			await borrowColumns(pool, schema.association),
			await borrowColumns(pool, schema.contactChoices),
		];
		giveBack = async () => {
			for (const back of borrowed) await back();
		};
	} else if (!template) await upgrade();
	const files = sourceStore(root);
	const books = createPrivateFiles(["invoices"], root);
	async function operator(actions: string[]) {
		const a = { userId: randomUUID(), sessionId: randomUUID() };
		await db.insert(schema.user).values({
			id: a.userId,
			name: "Operator",
			email: `${a.userId}@example.test`,
			emailVerified: true,
			twoFactorEnabled: true,
		});
		// The flag stands for an authenticator, and an upgrade checks that.
		await db.insert(schema.twoFactor).values({
			id: a.userId,
			userId: a.userId,
			secret: "sealed secret",
			backupCodes: "sealed codes",
			verified: true,
		});
		await db.insert(schema.session).values({
			id: a.sessionId,
			userId: a.userId,
			token: randomUUID(),
			expiresAt: new Date(Date.now() + 300000),
			factorVerified: true,
		});
		if (actions.length)
			await db.insert(schema.accessGrants).values(
				actions.map((action) => ({
					userId: a.userId,
					role: "administrator",
					action,
				})),
			);
		return a;
	}
	const a = await operator([
		...more,
		"migration.manage",
		"properties.view",
		"properties.correct",
		"accounting.view",
		"accounting.post",
		"accounting.correct",
		"vendors.view",
		"vendors.correct",
	]);
	await db.insert(schema.association).values({
		administratorId: a.userId,
		acceptedAt: new Date(),
		displayName: "Maple Hollow Homeowners Association",
		remittanceAddress: "1 Maple Hollow",
	});
	const stage = (body: string, file = "export.csv", label = "Prior export") =>
		files.stage(
			db,
			a,
			new Request(env.APP_BASE_URL, {
				method: "POST",
				headers: {
					"X-Label": encodeURIComponent(label),
					"X-Kind": file.endsWith(".csv") ? "csv" : "reference",
					"X-File-Name": encodeURIComponent(file),
				},
				body,
			}),
		);
	const change = (input: Edit) =>
		updateMigration(db, a, edit.parse(input), files);
	async function review(source: string, preview: string) {
		const data = await loadMigration(db, a, { source, preview }, files);
		const plan = data.plans.find((p) => p.id === preview);
		if (!data.review || !plan) throw new Error("No review");
		return { ...data.review, plan, unowned: data.unowned };
	}
	async function confirm(source: string, preview: string) {
		const { controls, snapshot, plan } = await review(source, preview);
		await change({
			kind: "confirm",
			id: preview,
			revision: plan.revision,
			controls,
			snapshot,
		});
	}
	const act = (input: unknown, actor = a, store = books) =>
		migrateHistory(db, actor, historyAction.parse(input), files, store);
	async function rehearse(options: Options) {
		const result = await act({ kind: "rehearse", options });
		if (!result) throw new Error("No result");
		return result;
	}
	// Warnings stop it, unless the test accepts them as an operator would.
	async function apply(options: Options, accepted = false) {
		const { blockers, warnings, snapshot, totals } = await rehearse(options);
		const open = [...blockers, ...(accepted ? [] : warnings)];
		if (open.length) throw new Error(open.join("\n"));
		const { rows, debits, archived = "0", attachments } = totals;
		const result = await act({
			kind: "apply",
			options,
			confirmation: {
				snapshot,
				rows,
				debits,
				archived,
				attachments,
				...(accepted ? { accepted } : {}),
			},
		});
		if (!result?.id) throw new Error("Not applied");
		return result.id;
	}
	// Maps, confirms and applies a roster that needs no decisions. It adds homes,
	// so the operator is the superuser while it runs.
	async function addRoster(body: string, layout: Layout) {
		const source = await stage(body, `${randomUUID()}.csv`);
		const previewId = await change({ kind: "map", id: source, layout });
		await confirm(source, previewId);
		const [lent] = await db
			.insert(schema.accessGrants)
			.values({
				userId: a.userId,
				role: "administrator",
				action: "access.manage",
			})
			.returning();
		try {
			return await apply({
				sourceId: source,
				agreement: "Board minutes",
				plan: { type: "roster", previewId },
			});
		} finally {
			await db
				.delete(schema.accessGrants)
				.where(eq(schema.accessGrants.id, lent.id));
		}
	}
	async function chart() {
		const [fund] = await db
			.insert(schema.funds)
			.values({ code: "OP", kind: "operating", name: "Operating" })
			.returning();
		const accounts = await db
			.insert(schema.ledgerAccounts)
			.values([
				{ code: "1000", kind: "asset", name: "Checking" },
				{ code: "1100", kind: "asset", name: "Receivables" },
				{ code: "1200", kind: "asset", name: "Undeposited" },
				{ code: "2100", kind: "liability", name: "Unapplied payments" },
				{ code: "3000", kind: "equity", name: "Opening balances" },
				{ code: "4000", kind: "income", name: "Assessments" },
				{ code: "4100", kind: "income", name: "Late fees" },
				{ code: "4200", kind: "income", name: "Legal cost recovered" },
			])
			.returning();
		const id = (code: string) =>
			accounts.find((r) => r.code === code)?.id ?? "";
		await db.insert(schema.postingMappings).values([
			{ fundId: fund.id, accountId: id("1100"), purpose: "receivables" },
			{ fundId: fund.id, accountId: id("1200"), purpose: "undeposited" },
			{ fundId: fund.id, accountId: id("2100"), purpose: "unapplied" },
		]);
		const [period] = await db
			.insert(schema.fiscalPeriods)
			.values({
				startsOn: "2025-01-01",
				endsOn: "2025-12-31",
				yearEnd: "2025-12-31",
			})
			.returning();
		await db.insert(schema.billingPolicies).values({
			actorId: a.userId,
			revision: 1,
			settings: {
				prefix: "MH-",
				title: "Invoice",
				terms: "Due on the date shown",
				instructions: "Pay by check",
				partial: true,
				order: "oldest",
			},
		});
		return { fund, period, id };
	}
	// An account holder who was approved for the home they own.
	async function resident(personId: string) {
		const actor = await operator([]);
		const [link] = await db
			.select()
			.from(schema.propertyRelationships)
			.where(eq(schema.propertyRelationships.personId, personId));
		const [grant] = await db
			.insert(schema.accessGrants)
			.values({
				userId: actor.userId,
				role: "resident",
				action: "home.view",
				propertyId: link.propertyId,
			})
			.returning();
		await db.insert(schema.invitations).values({
			relationshipId: link.id,
			userId: actor.userId,
			email: `${actor.userId}@example.test`,
			expiresOn: "2099-01-01",
			claimedAt: new Date(),
			approvedAt: new Date(),
			approvedBy: a.userId,
			grantId: grant.id,
			createdBy: a.userId,
		});
		return actor;
	}
	// Every table and every sequence, to prove that an operation left no trace.
	async function census() {
		const { rows } = await pool.query<{ name: string }>(
			"select table_name as name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1",
		);
		const counts: Record<string, string> = {};
		for (const { name } of rows)
			counts[name] = (
				await pool.query(`select count(*)::text as n from "${name}"`)
			).rows[0].n;
		for (const row of (
			await pool.query(
				"select sequencename, last_value::text from pg_sequences where schemaname='public'",
			)
		).rows)
			counts[row.sequencename] = row.last_value;
		return counts;
	}
	// The sum of debits less credits by fund. Anything but zero is a defect.
	async function imbalance() {
		const { rows } = await pool.query(
			"select fund_code, sum(case side when 'debit' then cents else -cents end)::text as net from journal_line group by 1",
		);
		return rows.filter((r) => r.net !== "0");
	}
	return {
		db,
		pool,
		root,
		upgrade,
		a,
		files,
		books,
		operator,
		resident,
		stage,
		change,
		review,
		confirm,
		act,
		rehearse,
		apply,
		addRoster,
		chart,
		census,
		imbalance,
	};
}
