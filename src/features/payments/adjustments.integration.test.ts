import { randomUUID as uid } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import { createPrivateFiles } from "#/lib/private-files.server";
import { postEntry } from "../accounting/journal.server";
import { createAssociation } from "../association/association.server";
import { settings } from "../association/settings";
import {
	captureLogo,
	printableLogo,
	savedLogo,
} from "../billing/branding.server";
import {
	authorize,
	balances,
	lockBilling,
	paymentTotal,
	type Tx,
} from "../billing/context.server";
import { remindersFor } from "../billing/model";
import { invoicePdf } from "../billing/paper.server";
import { follow } from "./collections.server";
import type { Attempt, Result } from "./direct.server";
import type { Split } from "./model";
import { reconcilePayment } from "./settle.server";

function png() {
	const chunk = (name: string, data: Buffer) => {
		const bytes = Buffer.alloc(data.length + 12);
		bytes.writeUInt32BE(data.length);
		bytes.write(name, 4);
		data.copy(bytes, 8);
		bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
		return bytes;
	};
	return Buffer.concat([
		Buffer.from("89504e470d0a1a0a", "hex"),
		chunk("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])),
		chunk("IDAT", deflateSync(Buffer.from([0, 12, 53, 97]))),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

it("requires reviewed partial fee splits, preserves old receipt totals and retains the authorized invoice logo", async () => {
	const root = await mkdtemp(join(tmpdir(), "billing-"));
	const name = `adjustment_${uid().replaceAll("-", "")}`,
		admin = new pg.Pool({ connectionString: env.DATABASE_URL }),
		url = new URL(env.DATABASE_URL);
	url.pathname = `/${name}`;
	const pool = new pg.Pool({ connectionString: url.href }),
		db = drizzle(pool, { schema: s });
	try {
		await admin.query(`CREATE DATABASE "${name}"`);
		await migrate(db, { migrationsFolder: "drizzle" });
		async function account() {
			const id = uid(),
				sessionId = uid(),
				email = `${id}@example.test`;
			await db.insert(s.user).values({
				id,
				name: "Sample",
				email,
				twoFactorEnabled: true,
				emailVerified: true,
			});
			await db.insert(s.session).values({
				id: sessionId,
				userId: id,
				token: uid(),
				expiresAt: new Date(Date.now() + 300000),
				factorVerified: true,
			});
			return { userId: id, sessionId, email };
		}
		const a = await account(),
			actorId = a.userId,
			outsider = await account();
		const propertyId = uid(),
			payerId = uid(),
			relationshipId = uid(),
			fundId = uid(),
			invoiceId = uid(),
			day = "2024-05-01";
		const files = createPrivateFiles(["logo"], root);
		const key = files.createKey("logo");
		const logo = png();
		await files.putObject(key, logo);
		const invalid = Buffer.from(logo);
		invalid.writeUInt32BE(2049, 16);
		expect(() => printableLogo(invalid)).toThrow();
		await db.insert(s.association).values({
			administratorId: actorId,
			acceptedAt: new Date(),
			logoKey: key,
			displayName: "Sample",
			legalName: "Sample",
			remittanceAddress: "Desk",
		});
		await db
			.insert(s.accessGrants)
			.values(
				[
					"access.manage",
					"accounting.view",
					"accounting.send",
					"accounting.post",
					"accounting.correct",
					"accounting.approve",
				].map((action) => ({ role: "administrator", action, userId: actorId })),
			);
		const allowed = authorize(a, "post");
		const digest = await db.transaction(async (tx) => {
			await lockBilling(tx, allowed);
			return captureLogo(tx, allowed, key, files);
		});
		const directory = createAssociation(db, files);
		const record = await directory.read(a);
		if (!record || !digest) throw new Error();
		const { hasLogo: _logo, ...info } = record;
		expect(
			await directory.save(a, settings.parse({ ...info, logo: "remove" })),
		).toBe(true);
		await expect(
			savedLogo(db, authorize(outsider, "post"), digest, files),
		).rejects.toThrow();
		expect(await savedLogo(db, allowed, digest, files)).toEqual(logo);
		await db.insert(s.people).values({
			id: payerId,
			createdBy: actorId,
			name: "Sample",
			kind: "individual",
		});
		await db.insert(s.properties).values({
			id: propertyId,
			createdBy: actorId,
			lotId: "A",
			streetAddress: "1 North",
			status: "active",
		});
		await db.insert(s.propertyRelationships).values({
			id: relationshipId,
			createdBy: actorId,
			propertyId,
			personId: payerId,
			role: "owner",
			residence: "unknown",
			startsOn: day,
		});
		await db
			.insert(s.funds)
			.values({ id: fundId, code: "OP", kind: "operating", name: "Operating" });
		const [income, ar, clearing, fee] = await db
			.insert(s.ledgerAccounts)
			.values([
				{ code: "40", name: "Dues", kind: "income" },
				{ code: "11", name: "AR", kind: "asset" },
				{ code: "12", name: "Clearing", kind: "asset" },
				{ code: "50", name: "Fees", kind: "expense" },
			])
			.returning();
		await db.insert(s.postingMappings).values([
			{ fundId, purpose: "receivables", accountId: ar.id },
			{ fundId, purpose: "clearing", accountId: clearing.id },
			{ fundId, purpose: "processorFees", accountId: fee.id },
		]);
		await db.insert(s.fiscalPeriods).values({
			startsOn: "2024-01-01",
			endsOn: "2024-12-31",
			yearEnd: "2024-12-31",
		});
		const policy = {
			prefix: "A",
			title: "Invoice",
			terms: "Test",
			instructions: "Desk",
			partial: true,
			order: "oldest" as const,
		};
		await db
			.insert(s.billingPolicies)
			.values({ actorId, revision: 1, settings: policy });
		const entry = await db.transaction((tx) =>
			postEntry(tx, a, {
				sourceType: "invoice",
				sourceId: invoiceId,
				kind: "source",
				currency: "USD",
				accountingDate: day,
				reference: "A",
				lines: [
					{
						side: "debit",
						cents: 500,
						fundId,
						purpose: "receivables",
						propertyId,
						payerId,
					},
					{ side: "credit", cents: 500, fundId, accountId: income.id },
				],
			}),
		);
		const runId = uid();
		await db.insert(s.assessmentRuns).values({
			actorId,
			id: runId,
			settings: {
				kind: "annual",
				year: 2024,
				issueDate: day,
				dueDates: [day],
				accountId: income.id,
				fundId,
				expected: 1,
				amount: 500,
				description: "Sample",
				delivery: "email",
				reminders: "none",
				exclusions: {},
			},
			preview: {
				rows: [],
				count: 1,
				total: 500,
				fingerprint: uid(),
				installments: [{ dueOn: day, cents: 500 }],
			},
		});
		const [bill] = await db
			.insert(s.invoices)
			.values({
				id: invoiceId,
				runId,
				payerId,
				propertyId,
				fundId,
				actorId,
				issueDate: day,
				totalCents: 500,
				entryId: entry.id,
				issuedAt: new Date(),
				pdfKey: uid(),
				pdfHash: uid(),
				fingerprint: uid(),
				items: [
					{
						kind: "other",
						description: "Test",
						unitCents: 500,
						quantity: 1000,
						accountId: income.id,
					},
				],
				installments: [{ dueOn: day, cents: 500 }],
				snapshot: {
					logoDigest: digest,
					policy,
					property: "A",
					association: "Sample",
					remittance: "Desk",
					recipient: {
						id: payerId,
						name: "Sample",
						address: null,
						email: null,
					},
					terms: "Sample",
					delivery: "postal",
					reminders: "None",
				},
			})
			.returning();
		const pdf = await invoicePdf(
			bill,
			new Date(),
			false,
			await savedLogo(db, allowed, digest, files),
		);
		expect(Buffer.from(pdf).toString("latin1")).toContain("/Subtype /Image");
		const assessed = { ...bill, runId: uid() };
		expect(remindersFor(assessed)).toBe("none");
		expect(
			remindersFor({
				...assessed,
				snapshot: { ...bill.snapshot, reminderMode: "manual" },
			}),
		).toBe("manual");
		expect(
			remindersFor({
				...assessed,
				snapshot: { ...bill.snapshot, reminderMode: "policy" },
			}),
		).toBe("policy");
		await db.insert(s.collectionRules).values({
			actorId,
			scope: "association",
			rule: {
				authority: "Sample",
				dueDays: null,
				grace: 0,
				flat: null,
				bps: null,
				base: "original",
				repeatDays: null,
				cap: null,
				accountId: null,
				reminder: 1,
				escalate: null,
			},
			reason: "Sample",
		});
		let sends = 0;
		const reminder = (automatic: boolean) =>
			follow(
				a,
				invoiceId,
				"email",
				undefined,
				automatic,
				async (_actor, _input, options) => {
					if (!(await db.transaction(async (tx) => options?.gate?.(tx))))
						return "skipped" as const;
					sends++;
					return "accepted" as const;
				},
				db,
			);
		expect(await reminder(true)).toBe(false);
		expect(await reminder(false)).toBe(false);
		await db
			.update(s.invoices)
			.set({ snapshot: { ...bill.snapshot, reminderMode: "manual" } });
		expect(await reminder(true)).toBe(false);
		await db
			.update(s.invoices)
			.set({ snapshot: { ...bill.snapshot, reminderMode: "policy" } });
		expect(await reminder(true)).toBe(true);
		expect(await reminder(true)).toBe(false);
		expect(sends).toBe(1);
		const merchant = uid();
		await db.insert(s.merchantSettings).values({
			actorId,
			merchant,
			revision: 1,
			settings: {
				card: true,
				us_bank_account: false,
				autopay: null,
				bankRecovery: null,
				cardRecovery: {
					accountId: income.id,
					flat: 20,
					bps: 0,
					authority: "Test",
					pricing: "Test",
					through: day,
					cap: 20,
				},
			},
		});
		const [attempt] = await db
			.insert(s.attempts)
			.values({
				userId: actorId,
				payerId,
				relationshipId,
				propertyId,
				invoiceId,
				merchant,
				revision: 1,
				method: "card",
				amount: 500,
				recovery: 20,
				state: "open",
				returnUrl: "/",
			})
			.returning();
		const charge = {
			id: uid(),
			source: uid(),
			type: "payment",
			amount: 520,
			fee: 10,
			net: 510,
		};
		const refund = {
			id: uid(),
			source: uid(),
			type: "refund",
			amount: -105,
			fee: 0,
			net: -105,
		};
		const state: Result = {
			state: "confirmed",
			intent: uid(),
			charge: charge.source,
			parts: [charge, refund],
		};
		const resolve = async (tx: Tx) => {
			const actor = {
				via: "schedule" as const,
				userId: actorId,
				officeId: undefined,
			};
			const allowed = authorize(actor, "post");
			await lockBilling(tx, allowed);
			return { actor, allowed, today: day };
		};
		const apply = (row: Attempt, snapshot: Result, split?: Split, actor = a) =>
			db.transaction(
				async (tx) =>
					(
						await reconcilePayment(
							tx,
							row,
							snapshot,
							split ? { actor, split } : undefined,
							resolve,
						)
					).saved,
			);
		const held = await apply(attempt, state);
		expect(held.adjustment?.movement.id).toBe(refund.id);
		expect(await db.select().from(s.processorMovements)).toHaveLength(1);
		const split: Split = {
			action: "split",
			confirmed: true,
			reason: "Test",
			id: held.id,
			movement: refund.id,
			revision: held.revisionToken,
			invoiceCents: 100,
			feeCents: 5,
		};
		await expect(
			apply(held, state, { ...split, invoiceCents: 90 }),
		).rejects.toThrow("amounts");
		await expect(
			apply(held, state, { ...split, invoiceCents: 80, feeCents: 25 }),
		).rejects.toThrow("exceeds");
		await expect(apply(held, state, split, outsider)).rejects.toThrow();
		const adjusted = await apply(held, state, split);
		expect(adjusted.adjustment).toBeNull();
		expect(adjusted.state).toBe("partial");
		await expect(apply(held, state, split)).rejects.toThrow();
		const replayed = await apply(adjusted, state);
		expect(replayed.receiptId).toBe(adjusted.receiptId);
		if (!held.receiptId || !adjusted.receiptId) throw new Error();
		const receipt = (id: string) =>
			db.transaction((tx) => paymentTotal(tx, id, allowed));
		expect(await receipt(held.receiptId)).toContain("$5.20");
		expect(await receipt(adjusted.receiptId)).toContain("$4.15");
		const [billBalance] = await db.transaction((tx) => balances(tx, allowed));
		expect(billBalance.remaining).toBe(100);
		const booked = await db.select().from(s.processorMovements);
		expect(booked).toHaveLength(2);
		expect(booked.find((r) => r.id === refund.id)?.recoveryDelta).toBe(-5);
		const ledger = await db.select().from(s.journalLines);
		expect(
			ledger
				.filter((r) => r.accountId === clearing.id)
				.reduce((v, r) => v + (r.side === "debit" ? 1 : -1) * r.cents, 0),
		).toBe(405);
		const returned = await apply(replayed, {
			...state,
			parts: [
				charge,
				refund,
				{ ...refund, id: uid(), amount: -415, net: -415 },
			],
		});
		expect(returned.state).toBe("returned");
		expect(
			(await db.transaction((tx) => balances(tx, allowed)))[0].remaining,
		).toBe(500);
	} finally {
		await pool.end();
		try {
			await admin.query(`drop database if exists "${name}"`);
		} finally {
			await admin.end();
			await rm(root, { recursive: true, force: true });
		}
	}
}, 30000);
