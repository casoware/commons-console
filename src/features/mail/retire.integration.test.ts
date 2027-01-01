import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { createRegister } from "../access/register.server";
import { destinations } from "../forms/routing.server";
import { associations } from "../migration/testing";
import { inbox } from "./inbox.server";
import { lookup } from "./input";

const association = associations();

it("retires a mailbox that nothing uses any more, and deletes one that was never used", () =>
	association(async ({ db, operator }) => {
		const chief = await operator(["access.manage", "forms.manage"]);
		const register = createRegister(db);
		const create = async (title: string) => {
			const address = `${title.toLowerCase()}@example.test`;
			expect(
				await register.apply(chief, {
					kind: "mailbox",
					title,
					address,
					aliases: [],
					category: "Board",
				}),
			).toBe(true);
			const [box] = await db
				.select()
				.from(s.mailboxes)
				.where(eq(s.mailboxes.address, address));
			for (const action of ["view", "reply", "send", "manage"])
				await db.insert(s.accessGrants).values({
					userId: chief.userId,
					role: "administrator",
					action: `mailbox.${action}`,
					mailboxId: box.id,
				});
			return box.id;
		};
		const act = (kind: "retire" | "restore", mailboxId: string, by = chief) =>
			register.apply(by, { kind, mailboxId });
		const routes = async () =>
			(await destinations(db, chief, "forms.manage"))
				.filter((d) => d.id.startsWith("mailbox:"))
				.map((d) => d.label);
		const shown = async () =>
			(await inbox(db, chief, lookup.parse({ page: 0 }))).available;

		const spare = await create("Spare");
		const office = await create("Office");
		expect(await routes()).toEqual(["Inbox · Office", "Inbox · Spare"]);
		// Managing what is in a mailbox does not include closing it.
		expect(await act("retire", spare, await operator([]))).toBe(false);
		expect(await act("retire", spare)).toBe(true);
		expect(
			await db.select().from(s.mailboxes).where(eq(s.mailboxes.id, spare)),
		).toEqual([]);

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
				mailboxId: office,
				createdBy: chief.userId,
			})
			.returning();
		const [thread] = await db
			.insert(s.mailThreads)
			.values({ mailboxId: office, subject: "Gate" })
			.returning();
		await db.insert(s.mailMessages).values({
			threadId: thread.id,
			mailboxId: office,
			status: "received",
			sender: "outside@example.test",
			subject: "Gate",
			body: "Text",
			headerId: "<gate@example.test>",
		});
		await expect(act("retire", office)).rejects.toThrow(
			"Office is still in use by the form “Contact” and 1 open conversation.",
		);
		await db
			.update(s.mailThreads)
			.set({ state: "resolved" })
			.where(eq(s.mailThreads.id, thread.id));
		await expect(act("retire", office)).rejects.toThrow("the form “Contact”.");
		// A later version sends it elsewhere. The earlier one keeps its record.
		await db
			.insert(s.publications)
			.values({ ...form, id: randomUUID(), revision: 2, mailboxId: null });
		expect(await act("retire", office)).toBe(true);
		expect(await act("retire", office)).toBe(false);

		expect(await routes()).toEqual([]);
		expect(await shown()).toMatchObject([
			{
				title: "Office",
				retired: true,
				view: true,
				send: false,
				manage: false,
			},
		]);
		// Its conversations stay readable.
		const read = await inbox(
			db,
			chief,
			lookup.parse({ page: 0, view: "all", mailboxId: office }),
		);
		expect(JSON.stringify(read)).toContain("Gate");
		expect(
			await register.apply(chief, {
				kind: "grant",
				role: "administrator",
				userId: chief.userId,
				mailboxId: office,
				actions: ["mailbox.export"],
			}),
		).toBe(false);
		await expect(create("Office")).rejects.toThrow("Restore it instead");

		expect(await act("restore", office)).toBe(true);
		expect(await routes()).toEqual(["Inbox · Office"]);
		const events = await db
			.select({
				action: s.auditEvents.action,
				metadata: s.auditEvents.metadata,
			})
			.from(s.auditEvents);
		expect(
			events
				.filter((e) => /retire|restore/.test(e.action))
				.map((e) => [e.action, (e.metadata as { result: string }).result])
				.sort(),
		).toEqual([
			["access.restore", "restored"],
			["access.retire", "deleted"],
			["access.retire", "retired"],
		]);
	}));
