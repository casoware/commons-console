import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { readActor } from "../access/access.server";
import { createReview } from "../forms/review.server";
import { inbox } from "../mail/inbox.server";
import { lookup } from "../mail/input";
import { datesBetween } from "../meetings/dates.server";
import { workspace } from "../meetings/meetings.server";
import { associations } from "../migration/testing";
import { listHeld } from "../outbound/held.server";
import { assignedWork, waiting } from "./overview.server";

const association = associations();
const none = {
	requests: 0,
	ownRequests: 0,
	forms: 0,
	bank: 0,
	bankAt: null,
	bills: 0,
	otherBills: 0,
	held: 0,
	aside: 0,
	tasks: 0,
	unassigned: 0,
	mine: 0,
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
		const day = (days: number) =>
			new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
		const dates = async (rights: string[]) =>
			datesBetween(db, await operator(rights), { from: day(0), to: day(9) });
		expect(
			(await dates(["meetings.manage"])).map(({ title, note }) => [
				title,
				note,
			]),
		).toEqual([
			["Board 1", "Hall · Not approved yet"],
			["Board 2", "Hall · Not approved yet"],
		]);
		expect(await dates(["accounting.view"])).toEqual([]);
		const administrator = await operator(["access.manage"]);
		expect(await waiting(db, administrator)).toEqual({ ...none, held: 1 });
		expect((await listHeld(db, administrator, {})).matching).toBe(1);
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

it("lists what has this person's name on it, by the rules of each screen", () =>
	association(async ({ db, a, operator }) => {
		const clerk = await operator([]),
			colleague = await operator([]);
		const [secretary, president] = await db
			.insert(s.offices)
			.values([
				{ title: "Secretary", kind: "officer" },
				{ title: "President", kind: "officer" },
			])
			.returning();
		await db.insert(s.officeTerms).values([
			{
				officeId: secretary.id,
				userId: clerk.userId,
				startsAt: new Date(0),
			},
			{
				officeId: president.id,
				userId: colleague.userId,
				startsAt: new Date(0),
			},
		]);
		await db
			.insert(s.sessionOffice)
			.values([clerk, colleague].map(({ sessionId }) => ({ sessionId })));
		const acting = await readActor(db, clerk),
			other = await readActor(db, colleague);
		const [open, closed] = await db
			.insert(s.mailboxes)
			.values(
				["open", "closed"].map((title) => ({
					title,
					kind: "Board",
					address: `${title}@example.test`,
				})),
			)
			.returning();
		await db.insert(s.accessGrants).values([
			...(["mailbox.view", "mailbox.reply"] as const).map((action) => ({
				officeId: secretary.id,
				role: "officer" as const,
				action,
				mailboxId: open.id,
			})),
			{ officeId: secretary.id, role: "officer", action: "forms.review" },
			{ officeId: secretary.id, role: "officer", action: "checklists.work" },
		]);
		const thread = async (
			mailboxId: string,
			subject: string,
			assignedTo?: string,
		) => {
			const [row] = await db
				.insert(s.mailThreads)
				.values({ mailboxId, subject, assignedTo })
				.returning();
			await db.insert(s.mailMessages).values({
				mailboxId,
				threadId: row.id,
				headerId: `<${randomUUID()}@example.test>`,
				subject,
				sender: "owner@example.test",
				recipients: ["office@example.test"],
				body: "Text",
				status: "received",
				receivedAt: new Date(),
			});
		};
		await thread(open.id, "Nobody has this");
		await thread(open.id, "Mine", clerk.userId);
		// Nobody has a conversation whose holder can no longer answer.
		await thread(
			open.id,
			"Held by somebody without the right",
			colleague.userId,
		);
		await thread(closed.id, "In a mailbox I cannot open", clerk.userId);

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
				createdBy: a.userId,
			})
			.returning();
		await db.insert(s.submissions).values(
			[
				{ status: "submitted" as const, handlerId: clerk.userId },
				{ status: "approved" as const, handlerId: clerk.userId },
				{ status: "submitted" as const, handlerId: colleague.userId },
			].map((row) => ({
				...row,
				handledAt: new Date(),
				routeEveryone: true,
				nonce: randomUUID(),
				revisionId: form.id,
				answers: [],
			})),
		);
		const task = (
			officeId: string,
			title: string,
			status: "open" | "complete" = "open",
		) => ({
			officeId,
			title,
			status,
			year: 2026,
			dueOn: "2026-01-15",
			createdBy: a.userId,
		});
		await db
			.insert(s.workItems)
			.values([
				task(secretary.id, "File the minutes"),
				task(secretary.id, "Done already", "complete"),
				task(president.id, "Sign the budget"),
			]);

		const work = await assignedWork(db, acting);
		expect(work.mail.unassigned).toMatchObject({
			count: 2,
			rows: [
				{ subject: "Held by somebody without the right" },
				{ subject: "Nobody has this", party: "owner@example.test" },
			],
		});
		expect(work.mail.mine).toMatchObject({
			count: 1,
			rows: [{ subject: "Mine", box: "open" }],
		});
		expect(work.tasks.map((row) => row.title)).toEqual(["File the minutes"]);
		expect(work.tasks[0].late).toBe(true);
		expect(work.forms).toHaveLength(1);
		expect(work.bills).toEqual([]);
		expect(await waiting(db, acting)).toMatchObject({
			unassigned: 2,
			mine: 1,
			tasks: 1,
		});
		// The number beside a screen in the menu is what its page lists.
		const number = await waiting(db, acting);
		for (const view of ["unassigned", "mine"] as const) {
			const page = await inbox(db, acting, lookup.parse({ view }));
			expect(page.rows).toHaveLength(number[view]);
			expect(page.counts?.[view]).toBe(number[view]);
		}
		const forms = await createReview(db, async () => {}).list(acting);
		expect(
			forms.filter((row) => ["submitted", "answered"].includes(row.status)),
		).toHaveLength(number.forms);
		const calendar = await workspace(db, acting);
		const own = calendar.offices.filter((row) => row.mine).map(({ id }) => id);
		expect(
			calendar.items.filter(
				(row) =>
					row.status !== "complete" &&
					row.officeId &&
					own.includes(row.officeId),
			),
		).toHaveLength(number.tasks);

		// Without the right, a name on the record opens nothing.
		const empty = {
			mail: {
				unassigned: { count: 0, rows: [] },
				mine: { count: 0, rows: [] },
			},
			forms: [],
			bills: [],
			closings: [],
		};
		expect(await assignedWork(db, other)).toMatchObject(empty);
		// The personal account does not show the work of an office.
		await db
			.delete(s.sessionOffice)
			.where(eq(s.sessionOffice.sessionId, clerk.sessionId));
		expect(await assignedWork(db, clerk)).toEqual({ ...empty, tasks: [] });
	}));

it("shows a closing to whoever may see the request, and terms that end together once", () =>
	association(async ({ db, a, operator }) => {
		const day = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
		const range = { from: day, to: day };
		const [closing, home] = [randomUUID(), randomUUID()];
		const [form] = await db
			.insert(s.publications)
			.values({
				familyId: randomUUID(),
				revision: 1,
				section: "form",
				title: "Closing information",
				body: "",
				email: "",
				audience: "public",
				template: "closing",
				fields: [
					{
						id: home,
						type: "text",
						label: "Property address",
						required: true,
						choices: [],
						when: null,
					},
					{
						id: closing,
						type: "date",
						label: "Expected closing",
						required: false,
						choices: [],
						when: null,
					},
				],
				routeEveryone: true,
				createdBy: a.userId,
			})
			.returning();
		await db.insert(s.submissions).values(
			(["submitted", "denied"] as const).map((status) => ({
				nonce: randomUUID(),
				revisionId: form.id,
				status,
				routeEveryone: true,
				answers: [
					{ field: home, value: "18 Oak Drive" },
					{ field: closing, value: day },
				],
			})),
		);
		const seats = await db
			.insert(s.offices)
			.values(
				["Secretary", "Treasurer"].map((title) => ({
					title,
					kind: "officer" as const,
				})),
			)
			.returning();
		for (const seat of seats)
			await db.insert(s.officeTerms).values({
				officeId: seat.id,
				userId: (await operator([])).userId,
				startsAt: new Date(0),
				expectedEnd: new Date(`${day}T17:00:00Z`),
			});
		const titles = async (rights: string[]) =>
			(await datesBetween(db, await operator(rights), range)).map(
				({ title, note }) => [title, note],
			);
		expect(await titles(["forms.review"])).toEqual([
			["Closing of 18 Oak Drive", undefined],
		]);
		expect(await titles(["access.manage"])).toEqual([
			["2 office terms end", "Secretary, Treasurer"],
		]);
		expect(await titles(["properties.view"])).toEqual([]);
	}));
