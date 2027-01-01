import { randomUUID as uid } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import { homeBilling } from "../billing/read.server";
import { resident } from "./households.server";
import { updateHousehold } from "./residents.server";
import { confirmSale, previewSale } from "./transfer.server";

it("expires only the affected title, mandate, notice and financial access when a second home is retained", async () => {
	const name = `sale_${uid().replaceAll("-", "")}`,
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
			createdBy = a.userId,
			actorId = createdBy,
			seller = await account(),
			buyer = await account();
		await db.insert(s.association).values({ administratorId: createdBy });
		await db.insert(s.accessGrants).values(
			[
				"properties.view",
				"properties.invite",
				"properties.correct",
				"properties.approve",
				"properties.transfer",
				"accounting.view",
			].map((action) => ({
				action,
				role: "administrator",
				userId: createdBy,
			})),
		);
		const propertyId = uid(),
			second = uid(),
			relationshipId = uid(),
			payerId = uid(),
			incoming = uid(),
			fundId = uid(),
			invoiceId = uid();
		const owner = { createdBy, kind: "individual" as const, name: "Sample" };
		await db.insert(s.people).values([
			{ ...owner, id: payerId, email: seller.email },
			{ ...owner, id: incoming, email: buyer.email },
		]);
		for (const id of [propertyId, second]) {
			const link = id === propertyId ? relationshipId : uid();
			await db.insert(s.properties).values({
				id,
				status: "active",
				lotId: id,
				streetAddress: id,
				section: id,
				createdBy,
			});
			await db.insert(s.propertyRelationships).values({
				id: link,
				role: "owner",
				propertyId: id,
				personId: payerId,
				residence: "unknown",
				startsOn: "2020-01-01",
				createdBy,
			});
			const grantId = uid();
			await db.insert(s.accessGrants).values({
				id: grantId,
				userId: seller.userId,
				role: "owner",
				propertyId: id,
				action: "home.view",
			});
			await db.insert(s.invitations).values({
				relationshipId: link,
				userId: seller.userId,
				email: seller.email,
				approvedAt: new Date(),
				approvedBy: createdBy,
				claimedAt: new Date(),
				grantId,
				expiresOn: "2099-12-31",
				createdBy,
			});
		}
		await db
			.insert(s.funds)
			.values({ id: fundId, name: "Operating", code: "OP", kind: "operating" });
		await db.insert(s.invoices).values({
			id: invoiceId,
			actorId,
			fundId,
			propertyId,
			payerId,
			issueDate: "2024-01-01",
			totalCents: 500,
			items: [],
			installments: [],
			fingerprint: uid(),
			snapshot: {
				association: "Sample",
				remittance: "Desk",
				policy: {
					title: "Invoice",
					prefix: "A",
					partial: false,
					terms: "Terms",
					order: "listed",
					instructions: "Contact",
				},
				recipient: {
					id: payerId,
					name: "Seller",
					address: null,
					email: seller.email,
				},
				property: "Test",
				delivery: "Manual",
				terms: "Terms",
				reminders: "None",
			},
		});
		const merchant = uid(),
			revision = 1;
		await db.insert(s.merchantSettings).values({
			actorId,
			revision,
			merchant,
			settings: {
				card: true,
				us_bank_account: false,
				autopay: "Test",
				cardRecovery: null,
				bankRecovery: null,
			},
		});
		const base = {
			method: "card" as const,
			propertyId,
			relationshipId,
			payerId,
			userId: seller.userId,
			invoiceId,
			merchant,
			revision,
		};
		await db.insert(s.mandates).values({
			...base,
			terms: {
				confirmed: true,
				until: "2099-01-01",
				limit: 500,
				noticeDays: 1,
			},
		});
		await db.insert(s.attempts).values({
			...base,
			amount: 500,
			recovery: 0,
			state: "processing",
			returnUrl: "/",
		});
		for (const section of [propertyId, second]) {
			await db.insert(s.notices).values({
				id: section,
				kind: "official",
				audience: "owners",
				title: "Review",
				body: "Notice",
				section,
				pinned: false,
				urgent: false,
				startsAt: new Date(0),
				expiresAt: new Date("2099-01-01"),
				createdBy,
			});
			await db.insert(s.noticeDeliveries).values({
				noticeId: section,
				personId: payerId,
				revision: 1,
				status: "queued",
				reason: "Fixture",
			});
		}
		const bill = (actor: typeof buyer) =>
			db
				.select({ id: s.invoices.id })
				.from(s.invoices)
				.where(homeBilling(actor, s.invoices.propertyId, s.invoices.issueDate));
		expect(await bill(seller)).toHaveLength(1);
		const data = await previewSale(db, a, propertyId);
		const input = {
			propertyId,
			snapshot: data.snapshot,
			effective: "2024-01-01",
			sellers: [relationshipId],
			buyers: [incoming],
			reason: "Recorded title",
			followup: "",
			welcome: "Welcome",
			expires: "2099-01-01",
			documents: [],
			confirmed: true,
		};
		const messages: string[] = [];
		const send = async ({ email }: { email: string }) => {
			messages.push(email);
		};
		await expect(confirmSale(db, a, input, send)).rejects.toThrow();
		input.followup = "Review processor settlement";
		const result = await confirmSale(db, a, input, send);
		expect(result.pending).toEqual([]);
		expect(messages).toEqual([buyer.email]);
		await expect(confirmSale(db, a, input, send)).rejects.toThrow();
		expect((await resident(db, seller)).homes.map((h) => h.id)).toEqual([
			second,
		]);
		expect((await db.select().from(s.mandates))[0].cancelledAt).toBeTruthy();
		const status = async (id: string) =>
			(
				await db
					.select()
					.from(s.noticeDeliveries)
					.where(eq(s.noticeDeliveries.noticeId, id))
			)[0].status;
		expect(await status(propertyId)).toBe("skipped");
		expect(await status(second)).toBe("queued");
		const invite = (await resident(db, buyer)).invitations[0];
		expect(
			(
				await updateHousehold(db, buyer, {
					action: "claim",
					invitationId: invite.id,
				})
			).ok,
		).toBe(true);
		expect(
			(
				await updateHousehold(db, a, {
					action: "decide",
					invitationId: invite.id,
					propertyId,
					decision: "approve",
				})
			).ok,
		).toBe(true);
		expect((await resident(db, buyer)).homes.map((h) => h.id)).toEqual([
			propertyId,
		]);
		expect(await bill(buyer)).toHaveLength(0);
		expect(await bill(seller)).toHaveLength(0);
		expect(await db.select().from(s.invoices)).toHaveLength(1);

		// The buyer sells on the same day and keeps nothing.
		const last = uid();
		await db
			.insert(s.people)
			.values({ ...owner, id: last, email: `${last}@example.test` });
		const [held] = (await db.select().from(s.propertyRelationships)).filter(
			(r) => r.personId === incoming,
		);
		await confirmSale(
			db,
			a,
			{
				...input,
				snapshot: (await previewSale(db, a, propertyId)).snapshot,
				sellers: [held.id],
				buyers: [last],
			},
			send,
		);
		expect(
			(await db.select().from(s.propertyRelationships))
				.filter((r) => r.propertyId === propertyId)
				.map((r) => [r.personId, r.startsOn, r.endsOn])
				.sort((x, y) => `${x[1]}${x[2]}`.localeCompare(`${y[1]}${y[2]}`)),
		).toEqual([
			[payerId, "2020-01-01", input.effective],
			[incoming, input.effective, input.effective],
			[last, input.effective, null],
		]);
		expect((await resident(db, buyer)).homes).toEqual([]);
	} finally {
		await pool.end();
		await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
		await admin.end();
	}
}, 30000);
