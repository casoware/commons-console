import { randomUUID as uid } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import { originals } from "../billing/paper.server";
import { allocateReceipt, reverseReceipt } from "../billing/settlement.server";
import { quote } from "./fee";
import { digest } from "./notice.server";
import { desk, downloadStatement, processRequest } from "./processing.server";
import { createReview } from "./review.server";

it("keeps closing authority, disclosure, payment and approval independent across reissue and reversal", async () => {
	const name = `closings_${uid().replaceAll("-", "")}`;
	const admin = new pg.Pool({ connectionString: env.DATABASE_URL }),
		url = new URL(env.DATABASE_URL);
	url.pathname = `/${name}`;
	const pool = new pg.Pool({ connectionString: url.href }),
		db = drizzle(pool, { schema: s });
	const a = { userId: uid(), sessionId: uid() },
		createdBy = a.userId;
	const queue = async () => {};
	const review = createReview(db, queue);
	const propertyId = uid(),
		payerId = uid(),
		id = uid(),
		field = uid(),
		evidenceId = uid(),
		fundId = uid(),
		accountId = uid();
	const clean: string[] = [];
	try {
		await admin.query(`CREATE DATABASE "${name}"`);
		await migrate(db, { migrationsFolder: "drizzle" });
		await db.insert(s.user).values({
			id: createdBy,
			name: "Reviewer",
			email: `${uid()}@example.test`,
			emailVerified: true,
			twoFactorEnabled: true,
		});
		await db.insert(s.session).values({
			id: a.sessionId,
			userId: createdBy,
			token: uid(),
			expiresAt: new Date(Date.now() + 300000),
			factorVerified: true,
		});
		await db.insert(s.association).values({
			administratorId: createdBy,
			displayName: "Example",
			remittanceAddress: "Example",
		});
		await db.insert(s.accessGrants).values(
			[
				"accounting.view",
				"accounting.post",
				"accounting.correct",
				"accounting.approve",
				"forms.review",
				"forms.assign",
				"forms.decide",
				"properties.view",
				"closings.verify",
				"closings.prepare",
				"closings.release",
			].map((action) => ({
				role: "administrator",
				userId: createdBy,
				action,
			})),
		);
		await db.insert(s.properties).values({
			id: propertyId,
			createdBy,
			status: "active",
			lotId: "Example",
			streetAddress: "Test",
		});
		await db.insert(s.people).values({
			id: payerId,
			createdBy,
			name: "Outside payer",
			kind: "entity",
		});
		await db.insert(s.fiscalPeriods).values({
			startsOn: "2024-01-01",
			endsOn: "2024-12-31",
			yearEnd: "2024-12-31",
		});
		await db
			.insert(s.funds)
			.values({ id: fundId, name: "General", code: "OP", kind: "operating" });
		await db.insert(s.billingPolicies).values({
			revision: 1,
			actorId: createdBy,
			settings: {
				prefix: "INV-",
				title: "Notice",
				terms: "Terms",
				instructions: "Contact treasury",
				partial: true,
				order: "listed",
			},
		});
		await db
			.insert(s.ledgerAccounts)
			.values({ name: "Income", code: "400", kind: "income", id: accountId });
		for (const purpose of [
			"receivables",
			"unapplied",
			"undeposited",
		] as const) {
			const key = uid();
			await db.insert(s.ledgerAccounts).values({
				name: purpose,
				code: purpose,
				kind: purpose === "unapplied" ? "liability" : "asset",
				id: key,
			});
			await db
				.insert(s.postingMappings)
				.values({ purpose, fundId, accountId: key });
		}
		const fee = {
			rate: 103,
			payer: "outside",
			due: "issue",
			units: field,
			unlock: "both",
		} as const;
		const pub = {
			familyId: uid(),
			revision: 1,
			section: "form",
			audience: "public",
			title: "Inquiry",
			body: "Request",
			email: "",
			fields: [],
			createdBy,
		} as const;
		const [row, free] = await db
			.insert(s.publications)
			.values([
				{ ...pub, fields: [], fee, template: "closing" },
				{ ...pub, revision: 2, fields: [] },
			])
			.returning();
		const answers = [{ field, value: "3" }];
		expect(quote(fee, answers)?.total).toBe(309);
		expect(quote({ ...fee, units: null }, answers)?.total).toBe(103);
		const req = {
			id,
			nonce: uid(),
			revisionId: row.id,
			receiptEmail: `${uid()}@example.test`,
			reviewerId: createdBy,
			answers,
		};
		const freeId = uid();
		await db
			.insert(s.submissions)
			.values([req, { ...req, id: freeId, nonce: uid(), revisionId: free.id }]);
		await db.insert(s.submissionFiles).values({
			id: evidenceId,
			submissionId: id,
			field,
			name: "Proof",
			storageKey: uid(),
			byteCount: 4,
			contentType: "application/pdf",
			sha256: "0".repeat(64),
		});
		const apply = (input: unknown) => processRequest(db, a, input, queue);
		const prepare = {
			kind: "prepare",
			asOf: "2024-02-02",
			documents: [],
			notes: "Example",
			id,
			version: 1,
		};
		const invoice = {
			kind: "issue",
			accountId,
			fundId,
			payerId,
			propertyId,
			id,
			version: 2,
			issue: "2024-02-01",
			due: null,
			confirmed: true,
		};
		await expect(apply(prepare)).rejects.toThrow();
		await expect(
			apply({ ...invoice, id: freeId, version: 1 }),
		).rejects.toThrow();
		expect((await review.detail(a, freeId)).mayApprove).toBe(true);
		const verify = {
			kind: "verify",
			propertyId,
			payerId,
			evidenceId,
			authority: "Reviewed evidence",
			route: `person:${createdBy}`,
			id,
			version: 1,
		};
		await expect(apply({ ...verify, evidenceId: uid() })).rejects.toThrow();
		await apply(verify);
		expect((await desk(db, a, id)).issue).toBe(true);
		// The reason comes from billing and reaches the reviewer unchanged.
		await expect(
			apply({ ...invoice, issue: "1949-02-01" }),
		).rejects.toMatchObject({
			forUser: true,
			message: expect.stringContaining("There is no fiscal year for 1949"),
		});
		const invoiceId = await apply(invoice);
		expect(await apply(invoice)).toBe(invoiceId);
		const [issued] = await db.select().from(s.invoices);
		if (issued.pdfKey) clean.push(issued.pdfKey);
		expect(issued.totalCents).toBe(309);
		expect(issued.propertyId).toBeNull();
		expect((await review.detail(a, id)).settlement).toBe("Unpaid");
		const packet = await apply({ ...prepare, version: 2 });
		const release = {
			kind: "release",
			id,
			version: 3,
			packet,
			confirmed: true,
		};
		await expect(apply(release)).rejects.toThrow();
		const approve = { action: "approve", id, version: 3, message: "Accepted" };
		await expect(review.apply(a, approve)).rejects.toThrow();
		const payment = {
			kind: "check" as const,
			id: uid(),
			payerId,
			invoiceIds: [invoiceId],
			fundId,
			amount: 309,
			receivedOn: "2024-02-02",
			reference: "Receipt",
		};
		for (let i = 0; i < 2; i++)
			await db.transaction((tx) => allocateReceipt(tx, a, payment));
		expect(await db.select().from(s.receipts)).toHaveLength(1);
		const paid = await review.detail(a, id);
		expect(paid.settlement).toBe("Settled");
		expect(paid.status).toBe("submitted");
		expect(paid.mayApprove).toBe(true);
		await apply(release);
		const token = uid().replaceAll("-", "").repeat(2);
		await db.insert(s.formNotices).values({
			submissionId: id,
			version: 4,
			followupDigest: digest(token),
			expiresAt: new Date(Date.now() + 60000),
		});
		expect((await review.external({ token })).packet?.asOf).toBe(prepare.asOf);
		expect((await downloadStatement(db, packet, token, null)).status).toBe(200);
		await expect(downloadStatement(db, packet, null, a)).rejects.toThrow();
		const reissued = await apply({
			...prepare,
			asOf: "2024-02-03",
			version: 4,
		});
		expect(reissued).not.toBe(packet);
		await expect(downloadStatement(db, packet, token, null)).rejects.toThrow();
		await apply({ ...release, packet: reissued, version: 5 });
		await db.transaction((tx) =>
			reverseReceipt(tx, a, {
				action: "reverse",
				id: payment.id,
				reason: "Returned",
				accountingDate: "2024-02-04",
			}),
		);
		const reopened = await review.detail(a, id);
		expect(reopened.settlement).toBe("Unpaid");
		expect(reopened.status).toBe("submitted");
		expect(reopened.mayApprove).toBe(false);
		await expect(review.apply(a, { ...approve, version: 6 })).rejects.toThrow();
		expect(await db.select().from(s.propertyRelationships)).toHaveLength(0);
		await db
			.update(s.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(s.accessGrants.action, "forms.review"));
		await expect(desk(db, a, id)).rejects.toThrow();
	} finally {
		await pool.end();
		await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
		await admin.end();
		for (const key of clean) await originals.deleteObject(key);
	}
}, 30000);
