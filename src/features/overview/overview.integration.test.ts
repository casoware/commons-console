import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { associations } from "../migration/testing";
import { waiting } from "./overview.server";

const association = associations();
const none = {
	forms: 0,
	bank: 0,
	bills: 0,
	otherBills: 0,
	meeting: null,
	held: 0,
	aside: 0,
};

it("counts only what the person may open", () =>
	association(async ({ db, a, operator, chart }) => {
		const author = a.userId;
		const [box, closed] = await db
			.insert(s.mailboxes)
			.values(
				["Office", "Committee"].map((title) => ({
					title,
					kind: "Board",
					address: `${title.toLowerCase()}@example.test`,
				})),
			)
			.returning();
		const [form] = await db
			.insert(s.publications)
			.values({
				familyId: randomUUID(),
				revision: 1,
				section: "form",
				title: "Contact",
				body: "",
				email: "",
				audience: "public",
				fields: [],
				routeEveryone: true,
				createdBy: author,
			})
			.returning();
		await db.insert(s.submissions).values(
			[
				{ status: "submitted" as const, routeEveryone: true },
				{ status: "answered" as const, mailboxId: closed.id },
				{ status: "requested" as const, routeEveryone: true },
				{ status: "approved" as const, routeEveryone: true },
			].map((row) => ({
				...row,
				nonce: randomUUID(),
				revisionId: form.id,
				answers: [],
			})),
		);
		const books = await chart();
		const [bank] = await db
			.insert(s.bankAccounts)
			.values({
				accountId: books.id("1000"),
				kind: "checking",
				actorId: author,
			})
			.returning();
		await db.insert(s.bankTransactions).values(
			[false, true].map((pending) => ({
				bankId: bank.id,
				occurredOn: "2025-06-01",
				cents: 100,
				description: "Deposit",
				pending,
			})),
		);
		await db.insert(s.meetings).values(
			[-1, 2, 1].map((days) => ({
				title: `Board ${days}`,
				kind: "board" as const,
				audience: "board" as const,
				location: "Hall",
				startsAt: new Date(Date.now() + days * 86400000),
				endsAt: new Date(Date.now() + days * 86400000 + 3600000),
				agenda: "Agenda",
				createdBy: author,
			})),
		);
		await db.insert(s.heldMail).values({
			kind: "mailbox",
			ref: "someone@example.test",
			recipients: ["someone@example.test"],
			subject: "Sign in",
			blocked: 1,
		});
		await db.insert(s.mailQuarantine).values(
			[box, closed].map(({ id }) => ({
				mailboxId: id,
				folder: "inbox" as const,
				validity: "1",
				uid: 1,
				reason: "size",
			})),
		);

		expect(await waiting(db, await operator([]))).toEqual(none);
		expect(await waiting(db, await operator(["forms.review"]))).toEqual({
			...none,
			forms: 1,
		});
		expect(await waiting(db, await operator(["accounting.view"]))).toEqual({
			...none,
			bank: 1,
		});
		expect(
			await waiting(db, await operator(["meetings.manage"])),
		).toMatchObject({
			...none,
			meeting: { title: "Board 1", approved: false },
		});
		const administrator = await operator(["access.manage"]);
		expect(await waiting(db, administrator)).toEqual({ ...none, held: 1 });
		const clerk = await operator([]);
		await db.insert(s.accessGrants).values({
			userId: clerk.userId,
			role: "administrator",
			action: "mailbox.manage",
			mailboxId: box.id,
		});
		expect(await waiting(db, clerk)).toEqual({ ...none, aside: 1 });

		// Acting for an office shows what the office may open, and what this
		// person decides in their own name.
		const [office] = await db
			.insert(s.offices)
			.values({ title: "Secretary", kind: "officer" })
			.returning();
		await db.insert(s.officeTerms).values({
			officeId: office.id,
			userId: administrator.userId,
			startsAt: new Date(0),
		});
		await db
			.insert(s.sessionOffice)
			.values({ sessionId: administrator.sessionId, officeId: office.id });
		const acting = { ...administrator, officeId: office.id };
		expect(await waiting(db, acting)).toEqual({ ...none, held: 1 });
		// A session that changed its office shows nothing of either.
		expect(await waiting(db, administrator)).toEqual(none);
		await db.insert(s.accessGrants).values({
			officeId: office.id,
			role: "officer",
			action: "forms.review",
		});
		expect(await waiting(db, acting)).toEqual({ ...none, held: 1, forms: 1 });
	}));
