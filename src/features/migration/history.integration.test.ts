import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { unzipSync } from "fflate";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { scratchDatabase } from "#/db/testing";
import { env } from "#/env";
import { createPrivateFiles } from "#/lib/private-files.server";
import { allocateReceipt } from "../billing/settlement.server";
import { changeCustody, download } from "../custody/custody.server";
import { hash, sourceStore } from "./files.server";
import { archiveData, migrateHistory } from "./history.server";
import type { Options } from "./history-model";
import { loadMigration, updateMigration } from "./preview.server";

for (const strategy of ["opening", "full"] as const)
	it(`protects ${strategy} balances and source identities across interrupted and repeated imports`, async () => {
		const scratch = scratchDatabase("preview");
		const db = drizzle(scratch.pool, { schema });
		const root = await mkdtemp(join(tmpdir(), "preview-"));
		const files = sourceStore(root);
		try {
			await scratch.create();
			await migrate(db, { migrationsFolder: "drizzle" });
			const a = { userId: randomUUID(), sessionId: randomUUID() };
			await db.insert(schema.user).values({
				id: a.userId,
				name: "Test",
				email: `${a.userId}@example.test`,
				emailVerified: true,
				twoFactorEnabled: true,
			});
			await db.insert(schema.session).values({
				id: a.sessionId,
				userId: a.userId,
				token: randomUUID(),
				expiresAt: new Date(Date.now() + 300000),
				factorVerified: true,
			});
			await db
				.insert(schema.association)
				.values({ administratorId: a.userId, acceptedAt: new Date() });
			const text = "person,name,street,lot\nP1,First Person,1 North,A\n";
			const stage = (kind = "csv", body = text) =>
				files.stage(
					db,
					a,
					new Request(env.APP_BASE_URL, {
						method: "POST",
						headers: {
							"X-Label": "Register",
							"X-Kind": kind,
							"X-File-Name": "sample",
						},
						body,
					}),
				);
			await expect(stage()).rejects.toThrow();
			await db.insert(schema.accessGrants).values(
				[
					"migration.manage",
					"custody.export",
					"accounting.export",
					"properties.view",
					"properties.correct",
					"accounting.post",
					"accounting.view",
					"vendors.correct",
					"vendors.view",
				].map((action) => ({
					userId: a.userId,
					role: "administrator",
					action,
				})),
			);
			const source = await stage();
			const previewId = await updateMigration(
				db,
				a,
				{
					kind: "map",
					id: source,
					layout: {
						header: 0,
						sheet: 0,
						end: 2,
						mapping: {
							person: 0,
							name: 1,
							street: 2,
							lot: 3,
							starts: { parts: [], join: " ", otherwise: "2023-01-01" },
						},
					},
				},
				files,
			);
			const review = (
				await loadMigration(db, a, { source, preview: previewId }, files)
			).review;
			if (!review) throw new Error();
			await updateMigration(
				db,
				a,
				{
					kind: "confirm",
					id: previewId,
					revision: 1,
					snapshot: review.snapshot,
					controls: review.controls,
				},
				files,
			);
			const books = createPrivateFiles(["invoices"], root);
			const cutover = "2024-03-01",
				common = { strategy, cutover, agreement: "Approved worksheet" };
			const owners: Options = {
				agreement: common.agreement,
				sourceId: source,
				plan: { type: "roster", previewId },
			};
			const preview = (options: Options) =>
				migrateHistory(db, a, { kind: "rehearse", options }, files, books);
			async function confirm(options: Options) {
				const result = await preview(options);
				if (!result) throw new Error();
				expect(result.blockers).toEqual([]);
				const { rows, attachments, debits, archived = "0" } = result.totals;
				return {
					kind: "apply" as const,
					options,
					confirmation: {
						snapshot: result.snapshot,
						rows,
						attachments,
						archived,
						debits,
					},
				};
			}
			// Everybody else who imports leaves the homes as they are.
			expect((await preview(owners))?.blockers).toEqual([
				expect.stringContaining("only the superuser"),
			]);
			await db.insert(schema.accessGrants).values({
				userId: a.userId,
				role: "administrator",
				action: "access.manage",
			});
			const roster = await confirm(owners);
			const apply = (input: typeof roster) =>
				migrateHistory(db, a, input, files, books);
			const first = await apply(roster);
			expect(first?.totals).toMatchObject({ lots: 1, people: 1, rows: 1 });
			expect(await apply(roster)).toEqual(first);
			expect(await db.select().from(schema.propertyRelationships)).toHaveLength(
				1,
			);
			const [fund] = await db
				.insert(schema.funds)
				.values({ code: "FO", kind: "operating", name: "General" })
				.returning();
			const [, ar, held] = await db
				.insert(schema.ledgerAccounts)
				.values([
					{ code: "10", kind: "asset", name: "Bank" },
					{ code: "11", kind: "asset", name: "Receivable" },
					{ code: "20", kind: "liability", name: "Unapplied" },
					{ code: "30", kind: "equity", name: "Equity" },
					{ code: "40", kind: "income", name: "Income" },
				])
				.returning();
			await db.insert(schema.postingMappings).values([
				{ fundId: fund.id, accountId: ar.id, purpose: "receivables" },
				{ fundId: fund.id, accountId: held.id, purpose: "unapplied" },
			]);
			await db.insert(schema.fiscalPeriods).values({
				startsOn: "2024-01-01",
				endsOn: "2024-12-31",
				yearEnd: "2024-12-31",
			});
			await db
				.update(schema.association)
				.set({ displayName: "Association", remittanceAddress: "1 Test" });
			await db.insert(schema.billingPolicies).values({
				actorId: a.userId,
				revision: 1,
				settings: {
					prefix: "T",
					title: "Test",
					terms: "Terms",
					instructions: "Instructions",
					partial: true,
					order: "oldest",
				},
			});
			const evidence = "evidence";
			const attachment = await stage("reference", evidence);
			const opening = strategy === "opening";
			const headings = [
				"category",
				"id",
				"date",
				"label",
				"details",
				"lot",
				"person",
				"fund",
				"debit",
				"credit",
				"cents",
				"due",
				"attachment",
			];
			const sheet = [
				headings,
				[
					"invoice",
					"I",
					cutover,
					"Open",
					"",
					"A",
					"P1",
					"FO",
					"11",
					opening ? "30" : "40",
					"500",
					cutover,
					hash(evidence),
				],
				[
					"credit",
					"C",
					cutover,
					"Held",
					"",
					"A",
					"P1",
					"FO",
					opening ? "30" : "10",
					"20",
					"125",
					"",
					"",
				],
				[
					opening ? "opening" : "journal",
					"J",
					cutover,
					"Bank",
					"",
					"",
					"",
					"FO",
					"10",
					opening ? "30" : "40",
					"1000",
					"",
					"",
				],
				[
					"payment",
					"P",
					cutover,
					"Payment",
					"",
					"A",
					"P1",
					...(opening ? ["", "", ""] : ["FO", "10", "40"]),
					"25",
					"",
					"",
				],
				...[
					"vendor",
					"notice",
					"budget",
					"statement",
					"document",
					"request",
					"gap",
				].map((k) => [
					k,
					k,
					cutover,
					k,
					"Detail",
					"",
					"",
					"",
					"",
					"",
					"",
					"",
					"",
				]),
			]
				.map((r) => r.join(","))
				.join("\n");
			const history: Options = {
				...common,
				sourceId: await stage("csv", sheet),
				plan: {
					type: "records",
					sheet: 0,
					header: 0,
					...(opening ? {} : { payments: "post" as const }),
					mapping: Object.fromEntries(headings.map((k, i) => [k, i])),
				},
			};
			const bad = {
				...history,
				sourceId: await stage(
					"csv",
					sheet.replace(
						opening ? "opening,J" : "journal,J",
						opening ? "journal,J" : "opening,J",
					),
				),
			};
			expect((await preview(bad))?.blockers.join(" ")).toContain("overlap");
			const action = await confirm(history);
			expect(action.confirmation).toMatchObject({
				rows: 11,
				debits: opening ? "1625" : "1650",
				attachments: 1,
			});
			await expect(
				apply({
					...action,
					confirmation: { ...action.confirmation, debits: "0" },
				}),
			).rejects.toThrow();
			await expect(
				migrateHistory(db, a, action, files, {
					...books,
					putObject: async () => {
						throw new Error("interrupted");
					},
				}),
			).rejects.toThrow("interrupted");
			expect(await db.select().from(schema.journalEntries)).toHaveLength(0);
			const result = await apply(action);
			expect(await apply(action)).toEqual(result);
			expect((await preview(bad))?.blockers.join(" ")).toContain("already");
			expect(
				(
					await preview({ ...bad, strategy: opening ? "full" : "opening" })
				)?.blockers.join(" "),
			).toContain("another cutover or strategy");
			const lines = await db.select().from(schema.journalLines);
			for (const side of ["debit", "credit"])
				expect(
					String(
						lines
							.filter((r) => r.side === side)
							.reduce((s, r) => s + r.cents, 0),
					),
				).toBe(action.confirmation.debits);
			const [invoice] = await db.select().from(schema.invoices);
			expect(invoice.imported).toBe(true);
			expect((await archiveData(db, a, "invoice")).rows[0].attachmentId).toBe(
				attachment,
			);
			expect(await db.select().from(schema.billingDeliveries)).toHaveLength(0);
			expect(await db.select().from(schema.mailMessages)).toHaveLength(0);
			expect(await db.select().from(schema.vendors)).toHaveLength(1);
			const [heldReceipt] = await db.select().from(schema.receipts);
			expect(heldReceipt.imported).toBe(true);
			for (const scope of ["finance", "history"] as const) {
				const packageId = await changeCustody(
					db,
					a,
					{ kind: "prepare", scope, from: "2001-01-01", through: "2099-12-31" },
					root,
				);
				const bytes = await (
					await download(db, a, packageId, root)
				).arrayBuffer();
				const content = unzipSync(new Uint8Array(bytes));
				const json = (name: string) =>
					JSON.parse(Buffer.from(content[`${name}.json`]).toString());
				if (scope === "finance") {
					expect(json("lines")).toHaveLength(lines.length);
					expect(json("receipts")[0].id).toBe(heldReceipt.id);
					expect(hash(Buffer.from(content[`files/${invoice.id}`]))).toBe(
						invoice.pdfHash,
					);
				} else {
					expect(json("archive")).toHaveLength(12);
					expect(json("manifest").files).toBe(3);
					expect(Buffer.from(content[`files/${attachment}`]).toString()).toBe(
						evidence,
					);
				}
			}
			await db.transaction((tx) =>
				allocateReceipt(tx, a, {
					id: randomUUID(),
					payerId: invoice.payerId,
					propertyId: invoice.propertyId ?? undefined,
					fundId: fund.id,
					kind: "apply",
					amount: 125,
					receivedOn: cutover,
					invoiceIds: [invoice.id],
					reference: "Apply",
				}),
			);
			expect((await db.select().from(schema.allocations))[0].cents).toBe(125);
			await db.update(schema.accessGrants).set({ revokedAt: new Date() });
			await expect(apply(action)).rejects.toThrow();
		} finally {
			try {
				await scratch.drop();
			} finally {
				await rm(root, { recursive: true, force: true });
			}
		}
	}, 30000);
