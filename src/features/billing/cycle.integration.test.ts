// The billing cycle through two months on a clock that stands still.
import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { associations } from "../migration/testing";
import { changeHeld } from "../outbound/held.server";
import {
	applyLateCharges,
	readCollections,
} from "../payments/collections.server";
import { removeLateCharge } from "../payments/late.server";
import type { CycleSettings } from "./cycle";
import { noCycle } from "./cycle";
import {
	changeCycle,
	packs,
	readCycle,
	readCycles,
	runCycle,
	sendItem,
} from "./cycle.server";
import { allocateReceipt } from "./settlement.server";
import { type Maple, mapleHollow } from "./testing";

const association = associations();
type Mail = { to: string; text: string };
function tools({ db }: Maple) {
	const queued: string[] = [],
		told: { recipientId: string; title: string; email: boolean }[] = [],
		sent: Mail[] = [];
	const more = {
		queue: async (_tx: unknown, id: string) => void queued.push(id),
		send: async (
			_tx: unknown,
			{ recipientId, title }: { recipientId: string; title: string },
			channels: string[],
		) => void told.push({ recipientId, title, email: !!channels.length }),
	};
	const late = (day?: string) => applyLateCharges(day, db);
	return {
		queued,
		told,
		sent,
		run: () => runCycle(db, more, late),
		change: (actor: Maple["a"], input: Parameters<typeof changeCycle>[1]) =>
			changeCycle(actor, input, db, more, late),
		async deliver(outcome = "accepted") {
			for (const id of queued.splice(0))
				await sendItem(
					id,
					async ({ to, text }) => {
						sent.push({ to: String(Object(to[0]).address), text: text ?? "" });
						return { outcome };
					},
					db,
				);
			return sent.splice(0);
		},
	};
}
const settings: CycleSettings = {
	...noCycle,
	on: 15,
	homes: "open",
	lead: 10,
	again: 7,
};
const save = (
	town: Maple,
	{ change }: ReturnType<typeof tools>,
	values: Partial<CycleSettings> = {},
	actor = town.a,
	revision = 0,
) =>
	change(actor, {
		action: "settings",
		revision,
		settings: { ...settings, ...values },
	});
const pay = (
	town: Maple,
	home: { id: string; person: string },
	invoiceIds: string[],
	amount: number,
	receivedOn: string,
) =>
	town.write((tx) =>
		allocateReceipt(tx, town.a, {
			id: crypto.randomUUID(),
			kind: "check",
			payerId: home.person,
			propertyId: home.id,
			fundId: town.fund.id,
			invoiceIds,
			amount,
			receivedOn,
			reference: `Check ${receivedOn}`,
		}),
	);
async function clean(town: Maple) {
	for (const { key } of await town.db
		.select({ key: s.cycles.packKey })
		.from(s.cycles))
		if (key) await packs.deleteObject(key);
	await town.clean();
}

it("does nothing until the association sets a cycle", () =>
	association(async (kit) => {
		const town = await mapleHollow(kit);
		const cycle = tools(town);
		await town.bill(await town.home(), 10000, "2025-01-02", ["2025-02-01"]);
		await town.at("2025-02-15");
		expect(await cycle.run()).toEqual([]);
		// Saved, but still empty.
		await save(town, cycle, { on: null, homes: null, lead: null, again: null });
		await town.at("2025-04-15");
		expect(await cycle.run()).toEqual([]);
		expect(await town.db.select().from(s.cycles)).toEqual([]);
		expect([cycle.queued, cycle.told]).toEqual([[], []]);
		await clean(town);
	}));

it("reminds once before a due date, by post only if the association says so", () =>
	association(async (kit) => {
		const town = await mapleHollow(kit);
		const { db, a, at } = town;
		const cycle = tools(town);
		const [mail, quick] = [await town.home(), await town.home()];
		await town.home(false);
		const post = await town.home(false);
		for (const home of [mail, post])
			await town.bill(home, 20000, "2025-01-02", ["2025-02-01", "2025-08-01"]);
		const bill = await town.bill(quick, 5000, "2025-01-02", ["2025-02-01"]);
		await save(town, cycle, { on: null, homes: null });
		await at("2025-01-21");
		expect(await cycle.run()).toEqual([]);
		// Ten days before. Runs at the same time make one, and send it once.
		await at("2025-01-22");
		await Promise.all([cycle.run(), cycle.run(), cycle.run()]);
		await cycle.run();
		// Paid in the minute before it goes out.
		await pay(town, quick, [bill], 5000, "2025-01-21");
		cycle.queued.push(...cycle.queued);
		const reminders = await cycle.deliver();
		expect(reminders.map((one) => one.to)).toEqual([
			`${mail.person}@example.test`,
		]);
		expect(reminders[0].text).toContain(
			"A payment for 1 Maple Hollow is due on February 1, 2025.",
		);
		expect(reminders[0].text).toContain(
			"Please pay $100.00 by February 1, 2025",
		);
		const states = async () =>
			(await db.select().from(s.cycleItems)).map((row) => row.state).sort();
		expect(await states()).toEqual(["accepted", "none", "settled"]);
		// Whoever is about to remind them by hand sees that.
		const { list } = await readCollections(a, db);
		expect(
			list.flatMap(({ propertyId, reminded }) =>
				reminded ? [[propertyId, reminded.method, reminded.cycle]] : [],
			),
		).toEqual([[mail.id, "email", true]]);
		expect(cycle.told).toEqual([]);
		// The next due date, by post too.
		await save(town, cycle, { on: null, homes: null, post: true }, a, 1);
		await at("2025-07-22");
		await cycle.run();
		expect(await cycle.deliver()).toHaveLength(1);
		expect(cycle.told.map((one) => one.title)).toEqual([
			"1 reminder to print and mail for August 1, 2025",
		]);
		await clean(town);
	}));

// Money: a statement asks people to pay, so its balance has to be the one of
// the ledger, and what changed has to add up to it.
it("charges, states and hands over the printing by itself", () =>
	association(async (kit) => {
		const town = await mapleHollow(kit);
		const { db, a, at } = town;
		const cycle = tools(town);
		const [mail, post, paid] = [
			await town.home(),
			await town.home(false),
			await town.home(),
		];
		const dues: string[] = [];
		for (const home of [mail, post, paid])
			dues.push(
				await town.bill(home, 20000, "2025-01-02", [
					"2025-02-01",
					"2025-08-01",
				]),
			);
		await town.rule();
		await save(town, cycle);
		await pay(town, paid, [dues[2]], 20000, "2025-01-02");
		// The 15th of January: everybody gets the first statement.
		await at("2025-01-15");
		await cycle.run();
		const [first] = await cycle.deliver();
		expect(first.text).toContain("Balance now · $200.00");
		expect(first.text).toContain("Please pay $100.00 by February 1, 2025");

		cycle.told.splice(0);

		// A month on. The late charge comes first, and the statement has it.
		await at("2025-02-15");
		const before = await readCycles(a, db);
		expect(before.next.statement).toMatchObject({
			day: "2025-02-15",
			late: { count: 2, cents: 2000 },
		});
		await Promise.all([cycle.run(), cycle.run()]);
		const statements = await cycle.deliver();
		expect(statements).toHaveLength(1);
		expect(statements[0].text).toContain(
			"Since the statement of January 15, 2025",
		);
		expect(statements[0].text).toMatch(/Late charge · MH-\d+ · \$10\.00/);
		expect(statements[0].text).toContain("Balance now · $210.00");
		expect(statements[0].text).toContain("Please pay $110.00 now");
		expect(statements[0].text).toContain("/app/resident#pay");
		const items = await db.select().from(s.cycleItems);
		for (const home of [mail, post]) {
			const last = items.filter((item) => item.propertyId === home.id).at(-1);
			const data = last?.data;
			if (!data) throw new Error("No statement");
			expect(data.balance).toBe(await town.ledger(home.id));
			expect(
				data.opening + data.lines.reduce((sum, line) => sum + line.cents, 0),
			).toBe(data.balance);
			expect(data.open.reduce((sum, part) => sum + part.cents, 0)).toBe(
				data.balance,
			);
		}
		// The board is asked to print, once, and again after a week.
		expect(cycle.told.splice(0)).toEqual([
			{
				recipientId: a.userId,
				title: "1 statement to print and mail for February 15, 2025",
				email: true,
			},
		]);
		await at("2025-02-22");
		await cycle.run();
		await cycle.run();
		expect(cycle.told.splice(0)).toHaveLength(1);
		const made = (await readCycles(a, db)).cycles[0];
		expect(made).toMatchObject({
			day: "2025-02-15",
			emailed: 1,
			print: 1,
			lateCount: 2,
			lateCents: 2000,
			by: null,
		});
		await expect(
			cycle.change(a, { action: "mailed", id: made.id, on: "2025-02-14" }),
		).rejects.toThrow("Choose a day");
		await cycle.change(a, { action: "mailed", id: made.id, on: "2025-02-18" });
		expect(
			(await readCycle(a, made.id, db)).map((row) => [row.state, row.sentOn]),
		).toEqual([
			["accepted", "2025-02-15"],
			["mailed", "2025-02-18"],
		]);

		// The next month tells only what is new, and who paid gets nothing.
		await pay(town, mail, [dues[0]], 21000, "2025-02-20");
		await pay(town, post, [dues[1]], 5000, "2025-02-21");
		await at("2025-03-15");
		await cycle.run();
		expect(await cycle.deliver()).toEqual([]);
		expect((await readCycles(a, db)).cycles[0]).toMatchObject({
			lateCount: 0,
			lateCents: 0,
		});
		const last = (await db.select().from(s.cycleItems)).at(-1);
		expect(last).toMatchObject({
			propertyId: post.id,
			data: {
				since: "2025-02-15",
				opening: 21000,
				lines: [
					{
						on: "2025-02-21",
						text: "Payment received · Check",
						cents: -5000,
					},
				],
				balance: 16000,
			},
		});
		expect(await town.ledger(post.id)).toBe(16000);
		await clean(town);
	}));

// Money: a charge that is taken back shows as its own line, so the statement
// still adds up to what the ledger says.
it("states a late charge that the board took back", () =>
	association(async (kit) => {
		const town = await mapleHollow(kit);
		const { db, a, at } = town;
		const cycle = tools(town);
		const home = await town.home();
		await town.bill(home, 20000, "2025-01-02", ["2025-02-01"]);
		await town.rule();
		await save(town, cycle);
		await at("2025-02-15");
		await cycle.run();
		await cycle.deliver();
		const [charge] = await db.select().from(s.invoiceCharges);
		await town.write((tx) =>
			removeLateCharge(tx, a, charge.id, "Board error", "2025-02-15"),
		);
		await at("2025-03-15");
		await cycle.run();
		const last = (await db.select().from(s.cycleItems)).at(-1);
		expect(last?.data).toMatchObject({
			opening: 21000,
			lines: [
				{
					on: "2025-02-15",
					text: expect.stringMatching(/^Late charge · .*, removed$/),
					cents: -1000,
				},
			],
			balance: 20000,
		});
		expect(await town.ledger(home.id)).toBe(20000);
		await clean(town);
	}));

// Privacy and money: what a former owner owes is neither shown to the new owner
// nor asked of them, and is named to the board.
it("leaves the debt of a former owner off the statement of the new one", () =>
	association(async (kit) => {
		const town = await mapleHollow(kit);
		const { db, a } = town;
		const cycle = tools(town);
		const home = await town.home();
		await town.bill(home, 9000, "2025-01-02", ["2025-02-01"]);
		await save(town, cycle);
		await db
			.update(s.propertyRelationships)
			.set({ endsOn: "2025-02-03" })
			.where(eq(s.propertyRelationships.id, home.link));
		const buyer = await town.owner(home.id, "New owner", true, "2025-02-03");
		await town.at("2025-02-10");
		await town.bill({ id: home.id, ...buyer }, 4000, "2025-02-05", [
			"2025-03-01",
		]);
		expect((await readCycles(a, db)).next.statement).toMatchObject({
			outside: 9000,
			homes: [{ name: "New owner", balance: 4000 }],
		});
		await town.at("2025-02-15");
		await cycle.run();
		const [only] = await cycle.deliver();
		expect(only.to).toBe(`${buyer.person}@example.test`);
		expect(only.text).toContain("Balance now · $40.00");
		expect(only.text).not.toContain("$90.00");
		await clean(town);
	}));

it("goes on after its author left, and holds what the mail limit holds", () =>
	association(async (kit) => {
		const town = await mapleHollow(kit);
		const { db, a, at } = town;
		const cycle = tools(town);
		const home = await town.home();
		await town.bill(home, 9000, "2025-01-02", ["2025-06-01"]);
		const author = await kit.operator([]);
		await town.rights(author.userId, ["view", "correct"]);
		await town.signedIn();
		await save(town, cycle, {}, author);
		await db
			.delete(s.accessGrants)
			.where(eq(s.accessGrants.userId, author.userId));
		await at("2025-01-15");
		expect(await cycle.run()).toHaveLength(1);
		const { rows } = await db.execute(
			sql`select actor_type as kind, actor_id as id from audit_event where action='billing.cycle.statement'`,
		);
		expect(rows).toEqual([{ kind: "system", id: "billing-cycle" }]);
		// The gate holds it, and the page counts it.
		const [id] = cycle.queued;
		await cycle.deliver("held");
		await db.insert(s.heldMail).values({
			kind: "billing.cycle",
			ref: id,
			recipients: [`${home.person}@example.test`],
			subject: "Statement",
			blocked: 1,
		});
		expect((await readCycles(a, db)).cycles[0]).toMatchObject({
			held: 1,
			emailed: 0,
		});
		// Nobody released it, so the next statement takes its place, and tells
		// everything again, because this one never arrived.
		await at("2025-02-15");
		await cycle.run();
		expect((await readCycles(a, db)).cycles.map((row) => row.held)).toEqual([
			0, 0,
		]);
		const [next] = await cycle.deliver();
		expect(next.text).toContain("Your account");
		expect(next.text).not.toContain("Since the statement");
		const [held] = await db.select().from(s.heldMail);
		expect(held.state).toBe("discarded");
		expect(
			await changeHeld(db, a, { action: "release", ids: [held.id] }),
		).toEqual({ done: 0, left: 1 });
		await clean(town);
	}));

it("skips, runs early and tries a refused email again, for those who may", () =>
	association(async (kit) => {
		const town = await mapleHollow(kit);
		const { db, a, at } = town;
		const cycle = tools(town);
		await town.bill(await town.home(), 9000, "2025-01-02", ["2025-06-01"]);
		const reader = await kit.operator([]);
		await town.rights(reader.userId, ["view"]);
		await town.signedIn();
		await expect(save(town, cycle, {}, reader)).rejects.toThrow();
		await save(town, cycle);
		const one = { kind: "statement", reason: "Annual audit" } as const;
		await expect(
			cycle.change(reader, { action: "skip", day: "2025-01-15", ...one }),
		).rejects.toThrow();
		await cycle.change(a, { action: "skip", day: "2025-01-15", ...one });
		await at("2025-01-15");
		expect(await cycle.run()).toEqual([]);
		await expect(
			cycle.change(a, { action: "run", day: "2025-03-15", ...one }),
		).rejects.toThrow("changed");
		await cycle.change(a, { action: "run", day: "2025-02-15", ...one });
		await cycle.deliver("rejected");
		const [{ id }] = await db.select().from(s.cycleItems);
		await expect(
			cycle.change(reader, { action: "again", id }),
		).rejects.toThrow();
		await cycle.change(a, { action: "again", id });
		expect(await cycle.deliver()).toHaveLength(1);
		// It went out early, so its own day brings none.
		await at("2025-02-15");
		expect(await cycle.run()).toEqual([]);
		await at("2025-03-15");
		expect(await cycle.run()).toHaveLength(1);
		await clean(town);
	}));
