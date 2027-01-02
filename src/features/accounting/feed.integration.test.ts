import { randomUUID } from "node:crypto";
import type { FetchLike } from "@formless63/provider-http";
import { asc, eq } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { env } from "#/env";
import {
	createNotification,
	type NotificationInput,
} from "#/integrations/notifications/notifications.server";
import { getLogger } from "#/integrations/observability/runtime.server";
import { signed } from "#/lib/notification-email.server";
import { associations } from "../migration/testing";
import { saveSettings } from "../personal/personal.server";
import { previewStatement } from "../reports/reconciliation.server";
import { explain } from "./bank-balance";
import { modify, readFinance } from "./finance.server";
import { postEntry } from "./journal.server";
import { parseStatement } from "./parse-statement.server";
import { type FeedAction, feedLimits } from "./simplefin";
import {
	configureFeed as configure,
	feedStatus,
	scheduledSync,
} from "./simplefin.server";
import { bridge } from "./simplefin-client.server";
import { changeLine } from "./statement-lines.server";
import { importStatement, saveExceptions } from "./statement-store.server";
import type { StatementLine, StatementMapping } from "./statements";

const secret = "fixture-secret-4f1c";
const claimPath = "fixture-claim-9d27";
const setup = Buffer.from(
	`https://bridge.simplefin.org/simplefin/claim/${claimPath}`,
).toString("base64");
const accessUrl = `https://treasurer:${secret}@bridge.simplefin.org/simplefin`;
// The association's day. In UTC the evening belongs to tomorrow already.
const today = new Date().toLocaleDateString("en-CA", {
	timeZone: "America/New_York",
});
const day = (ago: number) =>
	new Date(Date.parse(today) - ago * 86400000).toISOString().slice(0, 10);
const noon = (on: string) => Date.parse(`${on}T17:00:00Z`) / 1000;

type Line = {
	id: string;
	posted: number;
	amount: string;
	description: string;
	pending?: boolean;
	transacted_at?: number;
};
const line = (
	id: string,
	on: string,
	amount: string,
	description = "Maple Hardware",
	pending = false,
): Line =>
	pending
		? { id, posted: 0, transacted_at: noon(on), amount, description, pending }
		: { id, posted: noon(on), amount, description };

// The shape SimpleFIN documents, with invented values.
function answer(
	lines: Record<string, unknown[]>,
	{ errlist = [] as unknown[], balance = "0.00", ...extra } = {},
) {
	return {
		errlist,
		connections: [
			{ conn_id: "CON-1", name: "Maple Savings Bank", org_id: "maple" },
			{ conn_id: "CON-2", name: "Hollow Credit Union", org_id: "hollow" },
		],
		accounts: [
			{
				id: "ACT-1",
				name: "Checking (4321)",
				conn_id: "CON-1",
				currency: "USD",
				balance,
				"balance-date": noon(day(0)) - 86400,
				transactions: lines.checking ?? [],
			},
			{
				id: "ACT-2",
				name: "Reserve Savings (8765)",
				conn_id: "CON-2",
				currency: "USD",
				balance: "0.00",
				"balance-date": noon(day(0)) - 86400,
				transactions: lines.savings ?? [],
			},
		],
		...extra,
	};
}

const file = associations();
type Kit = Parameters<Parameters<typeof file>[0]>[0];
// One association with two registers, and a SimpleFIN that says what it is told.
async function prepare(kit: Kit) {
	const { db, a } = kit;
	const [fund] = await db
		.insert(s.funds)
		.values({ code: "OP", name: "Operating", kind: "operating" })
		.returning();
	const [cash, reserve, offset] = await db
		.insert(s.ledgerAccounts)
		.values([
			{ code: "1000", name: "Checking", kind: "asset" },
			{ code: "1010", name: "Savings", kind: "asset" },
			{ code: "5000", name: "Repairs", kind: "expense" },
		])
		.returning();
	const year = today.slice(0, 4);
	await db.insert(s.fiscalPeriods).values(
		[Number(year) - 1, Number(year)].map((n) => ({
			startsOn: `${n}-01-01`,
			endsOn: `${n}-12-31`,
			yearEnd: `${n}-12-31`,
		})),
	);
	const [checking, savings] = await db
		.insert(s.bankAccounts)
		.values(
			[cash, reserve].map((account, index) => ({
				accountId: account.id,
				kind: index ? ("savings" as const) : ("checking" as const),
				actorId: a.userId,
				zeroOpeningOn: `${Number(year) - 1}-01-01`,
			})),
		)
		.returning();
	const simplefin = {
		next: answer({}) as unknown,
		status: 200,
		down: false,
		asked: [] as URL[],
	};
	const fetch: FetchLike = async (input, init) => {
		const url = new URL(input);
		simplefin.asked.push(url);
		if (simplefin.down) throw new Error(`refused ${accessUrl}`);
		return init.method === "POST"
			? new Response(accessUrl, { status: 200 })
			: new Response(JSON.stringify(simplefin.next), {
					status: simplefin.status,
				});
	};
	const io = {
		db,
		provider: bridge(fetch, { pause: 0 }),
		send: (
			tx: Parameters<typeof createNotification>[0],
			input: NotificationInput,
		) => createNotification(tx, input),
		// These tests refresh as often as they like. The limits have their own.
		limits: { provider: 1000, manual: 1000, apart: 0 },
	};
	const run = (input: FeedAction) => configure(a, input, io);
	const status = async () => {
		const found = await feedStatus(a, db);
		if (!found) throw new Error("No feed");
		return found;
	};
	return {
		kit,
		io,
		fund: fund.id,
		checking: checking.id,
		savings: savings.id,
		account: cash.id,
		offset: offset.id,
		simplefin,
		configure: run,
		async connect(from = day(20), daily = false) {
			const current = await feedStatus(a, db);
			await run({
				operation: "connect",
				setup,
				startedOn: from,
				connectionId: current?.id ?? null,
			});
			const { id, choices } = await status();
			const key = (name: string) =>
				choices.find((choice) => choice.name.startsWith(name))?.key ?? "";
			await run({
				operation: "map",
				connectionId: id,
				daily,
				mapped: {
					[key("Checking")]: checking.id,
					[key("Reserve")]: savings.id,
				},
			});
		},
		async sync() {
			const { id } = await status();
			return (await run({ operation: "sync", connectionId: id })).note;
		},
		scheduled: () => scheduledSync(AbortSignal.timeout(5000), io),
		held: () =>
			db
				.select()
				.from(s.bankTransactions)
				.orderBy(
					asc(s.bankTransactions.occurredOn),
					asc(s.bankTransactions.cents),
				),
		status,
		exceptions: async () => (await readFinance(a, db)).exceptions,
		uploadFile: (text: string, mapping?: StatementMapping) =>
			db.transaction(async (tx) => {
				const { lines, aside } = parseStatement(
					new TextEncoder().encode(text),
					"checking",
					mapping,
				);
				await importStatement(tx, a, modify(a), {
					bankId: checking.id,
					...(mapping ? { format: "csv", mapping } : { format: "ofx" }),
					digest: randomUUID(),
					storageKey: randomUUID(),
					byteCount: 1,
					lines,
				});
				await saveExceptions(tx, modify(a), checking.id, [], aside);
			}),
		upload: (lines: Omit<StatementLine, "rowNumber">[]) =>
			db.transaction((tx) =>
				importStatement(tx, a, modify(a), {
					bankId: checking.id,
					format: "csv",
					mapping: {
						date: "Date",
						description: "Description",
						amount: "Amount",
						order: "iso",
					},
					digest: randomUUID(),
					storageKey: randomUUID(),
					byteCount: 1,
					lines: lines.map((row, index) => ({
						...row,
						rowNumber: index + 1,
					})),
				}),
			),
		post: async (on: string, cents: number, reference: string) => {
			const sides = ["debit", "credit"] as const;
			const [here, there] = cents > 0 ? sides : [sides[1], sides[0]];
			const { id } = await db.transaction((tx) =>
				postEntry(tx, a, {
					sourceType: "manual",
					sourceId: randomUUID(),
					kind: "manual",
					currency: "USD",
					accountingDate: on,
					reference,
					lines: [
						{
							fundId: fund.id,
							accountId: cash.id,
							side: here,
							cents: Math.abs(cents),
						},
						{
							fundId: fund.id,
							accountId: offset.id,
							side: there,
							cents: Math.abs(cents),
						},
					],
				}),
			);
			return id;
		},
	};
}
const feed = (
	work: (f: Awaited<ReturnType<typeof prepare>>) => Promise<void>,
) => file(async (kit) => work(await prepare(kit)));
const summary = (rows: (typeof s.bankTransactions.$inferSelect)[]) =>
	rows.map((row) => [row.occurredOn, row.cents, row.pending, row.resolution]);

it("imports the good lines of every account and sets a bad one aside with its reason", () =>
	feed(async (f) => {
		const { db, a } = f.kit;
		await f.connect();
		f.simplefin.next = answer({
			checking: [
				line("T-1", day(9), "-45.10"),
				line("T-2", day(8), "0.00", "STATEMENT MAILED"),
				line("T-3", day(7), "12.345"),
				{ id: "T-4", posted: "yesterday", amount: "-1.00", description: "Odd" },
				line("T-5", day(6), "1200.5", ""),
				line("T-6", day(5), "-3.00"),
				line("T-6", day(5), "-4.00"),
			],
			savings: [line("T-1", day(9), "3.11", "Interest")],
		});
		await f.sync();
		expect((await f.held()).map((row) => [row.cents, row.description])).toEqual(
			expect.arrayContaining([
				[-4510, "Maple Hardware"],
				[120050, "No description"],
				[-300, "Maple Hardware"],
				[311, "Interest"],
			]),
		);
		expect(await f.held()).toHaveLength(4);
		const { failure } = await f.status();
		const exceptions = await f.exceptions();
		expect(failure).toBeNull();
		expect(
			exceptions.map((row) => [row.reason, row.amount, row.description]),
		).toEqual(
			expect.arrayContaining([
				["zero", "0.00", "STATEMENT MAILED"],
				["amount", "12.345", "Maple Hardware"],
				["unreadable", "-1.00", "Odd"],
				["repeated", "-4.00", "Maple Hardware"],
			]),
		);
		expect(exceptions).toHaveLength(4);
		const zero = exceptions.find((row) => row.reason === "zero")?.id ?? "";
		// Access is decided in the statement that reads or writes.
		const other = await f.kit.operator(["accounting.view"]);
		expect(await feedStatus(other, db)).toBeNull();
		await expect(
			db.transaction((tx) =>
				changeLine(tx, other, { action: "review", exceptionId: zero }),
			),
		).rejects.toThrow(/Access unavailable/);
		expect((await readFinance(other, db)).exceptions).toEqual([]);
		await db.transaction((tx) =>
			changeLine(tx, a, { action: "review", exceptionId: zero }),
		);
		// Another refresh neither asks again nor adds anything, and a line the bank
		// has corrected meanwhile is imported and leaves the list.
		f.simplefin.next = answer({
			checking: [
				line("T-2", day(8), "0.00", "STATEMENT MAILED"),
				line("T-3", day(7), "12.34"),
			],
		});
		await f.sync();
		expect((await f.exceptions()).map((row) => row.reason).sort()).toEqual([
			"repeated",
			"unreadable",
		]);
		expect(await f.held()).toHaveLength(5);
		const [review] = await db
			.select()
			.from(s.auditEvents)
			.where(eq(s.auditEvents.action, "accounting.bank.review-feed-line"));
		expect(review.actorId).toBe(a.userId);
	}));

it("keeps what one account sent when another cannot be read or saved", () =>
	feed(async (f) => {
		const { db } = f.kit;
		await f.connect();
		const broken = answer({
			checking: [line("T-1", day(3), "-45.10")],
			savings: [line("T-2", day(3), "5.00")],
		});
		f.simplefin.next = {
			...broken,
			accounts: [broken.accounts[0], { id: "ACT-2", name: 7 }],
		};
		expect(await f.sync()).toMatch(
			/“Reserve Savings \(8765\)” could not be read/,
		);
		expect(summary(await f.held())).toEqual([[day(3), -4510, false, null]]);
		const first = await f.status();
		expect(first.failure).toBe("attention");
		const through = (name: string, status = first) =>
			status.choices.find((choice) => choice.name.startsWith(name))?.through;
		expect(through("Checking")).not.toBeNull();
		// The account that failed is asked for from the first day again.
		expect(through("Reserve")).toBeNull();
		await db.execute(
			`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'no'; end $$;
			 create trigger refuse before insert on bank_transaction for each row when (new.bank_id='${f.checking}') execute function refuse()`,
		);
		f.simplefin.next = answer({
			checking: [line("T-3", day(2), "-7.00")],
			savings: [line("T-2", day(3), "5.00")],
		});
		expect(await f.sync()).toMatch(/“Checking \(4321\)” could not be saved/);
		expect((await f.held()).map((row) => row.cents)).toEqual([-4510, 500]);
		await db.execute("drop trigger refuse on bank_transaction");
		await f.sync();
		expect((await f.held()).map((row) => row.cents).sort()).toEqual([
			-4510, -700, 500,
		]);
		expect((await f.status()).failure).toBeNull();
	}));

it("saves the access at once and reads the accounts as a step that can be repeated", () =>
	feed(async (f) => {
		const connect = (token = setup) =>
			f.configure({
				operation: "connect",
				setup: token,
				startedOn: day(20),
				connectionId: null,
			});
		await expect(connect("bm90IGEgdG9rZW4=")).rejects.toThrow(
			/Nothing was sent, so the token still works/,
		);
		expect(f.simplefin.asked).toHaveLength(0);
		f.simplefin.down = true;
		await expect(connect()).rejects.toThrow(/may already be used/);
		// The claim is never repeated by itself.
		expect(f.simplefin.asked).toHaveLength(1);
		f.simplefin.down = false;
		f.simplefin.status = 500;
		const { note } = await connect();
		expect(note).toMatch(/do not need a new setup token/);
		const waiting = await f.status();
		expect(waiting).toMatchObject({ failure: "unavailable", choices: [] });
		f.simplefin.status = 200;
		f.simplefin.asked.length = 0;
		await f.configure({ operation: "read", connectionId: waiting.id });
		expect(f.simplefin.asked.map((url) => url.pathname)).toEqual([
			"/simplefin/accounts",
		]);
		const ready = await f.status();
		expect(ready.failure).toBeNull();
		expect(ready.choices).toMatchObject([
			{ name: "Checking (4321)", institution: "Maple Savings Bank", cents: 0 },
			{ name: "Reserve Savings (8765)", institution: "Hollow Credit Union" },
		]);
		// Reading again keeps the accounts under the keys they were mapped by.
		await f.configure({ operation: "read", connectionId: ready.id });
		expect((await f.status()).choices).toEqual(ready.choices);
	}));

it("shows what the provider says, keeps the data and reads the missing days later", () =>
	feed(async (f) => {
		const { db, a } = f.kit;
		await f.connect(day(20), true);
		const words = "Connection to Maple Savings Bank <may> need attention";
		f.simplefin.next = answer(
			{
				checking: [line("T-1", day(9), "-45.10")],
				savings: [line("T-2", day(9), "5.00")],
			},
			{ errlist: [{ code: "con.auth", msg: words, conn_id: "CON-1" }] },
		);
		expect(await f.scheduled()).toEqual({ updated: true });
		expect(await f.held()).toHaveLength(2);
		const status = await f.status();
		expect(status).toMatchObject({
			failure: "attention",
			notices: [{ atBank: true, text: words.replace(/[<>]/g, " ") }],
		});
		const [checking, savings] = status.choices;
		expect(checking.through).toBeNull();
		expect(savings.through).not.toBeNull();
		const told = () =>
			db
				.select()
				.from(s.notifications)
				.where(eq(s.notifications.recipientId, a.userId));
		expect(await told()).toMatchObject([
			{
				title: "Bank feed: needs attention at the bank",
				body: expect.stringContaining("/app/accounting"),
			},
		]);
		// It also goes to a private address, so it repeats nothing of the message.
		expect(JSON.stringify(await told())).not.toMatch(/Maple|Connection to/);
		await db
			.update(s.association)
			.set({ displayName: "Maple Hollow", acceptedAt: new Date() });
		const mail = await signed(db, (await told())[0]);
		expect(mail.subject).toBe(
			"Bank feed: needs attention at the bank · Maple Hollow",
		);
		expect(mail.text).toContain("Sent by Maple Hollow, because");
		// The same message again is no news.
		await f.scheduled();
		expect(await told()).toHaveLength(1);
		// The older form of the protocol sends only text.
		f.simplefin.next = answer({ savings: [line("T-3", day(1), "6.00")] }, {
			errlist: undefined as never,
			errors: ["Trouble at Hollow Credit Union"],
		} as never);
		await f.scheduled();
		expect((await f.held()).map((row) => row.cents)).toContain(600);
		expect(await told()).toHaveLength(2);
		f.simplefin.next = answer({});
		await f.scheduled();
		expect(await f.status()).toMatchObject({ failure: null, notices: [] });
		// A refused access waits for a person and is not a failed job.
		f.simplefin.status = 403;
		expect(await f.scheduled()).toEqual({ updated: false });
		expect((await f.status()).failure).toBe("reconnect");
		f.simplefin.status = 402;
		expect(await f.scheduled()).toEqual({ updated: false });
		expect((await f.status()).notices[0].text).toMatch(/payment/);
		f.simplefin.status = 503;
		f.simplefin.asked.length = 0;
		await expect(f.scheduled()).rejects.toThrow(/did not answer/);
		expect(f.simplefin.asked).toHaveLength(2);
		expect((await f.status()).failure).toBe("unavailable");
	}));

it("follows the notice choice of whoever manages it, and always shows the state", () =>
	feed(async (f) => {
		const { db, a } = f.kit;
		await f.connect(day(20), true);
		const sent: boolean[] = [];
		const send = (
			tx: Parameters<typeof createNotification>[0],
			input: NotificationInput,
			byEmail: boolean,
		) => {
			sent.push(!!byEmail);
			return createNotification(tx, input);
		};
		let round = 0;
		const trouble = async (app: boolean, email: boolean) => {
			await saveSettings(
				db,
				a,
				{},
				{
					notices: [{ notice: "accounting.bank-feed", app, email }],
				},
			);
			sent.length = 0;
			f.simplefin.next = answer(
				{},
				{ errlist: [{ code: "con.auth", msg: `Trouble ${++round}` }] },
			);
			await scheduledSync(AbortSignal.timeout(5000), { ...f.io, send });
			expect((await f.status()).failure).toBe("attention");
			return sent;
		};
		expect(await trouble(true, true)).toEqual([true]);
		expect(await trouble(true, false)).toEqual([false]);
		expect(await trouble(false, false)).toEqual([]);
	}));

it("imports only the days it asked for, each account from where it was read", () =>
	feed(async (f) => {
		await f.connect(day(50));
		f.simplefin.asked.length = 0;
		f.simplefin.next = answer({
			checking: [
				line("T-0", day(51), "-1.00"),
				line("T-1", day(50), "-2.00"),
				line("T-2", day(21), "-3.00"),
				line("T-3", day(20), "-4.00"),
				line("T-4", day(1), "-5.00", "Hold", true),
			],
		});
		await f.sync();
		expect(summary(await f.held())).toEqual([
			[day(50), -200, false, null],
			[day(21), -300, false, null],
		]);
		await f.sync();
		expect((await f.held()).map((row) => row.cents)).toEqual([
			-200, -300, -400, -500,
		]);
		const [first, second] = f.simplefin.asked.map((url) => ({
			start: Number(url.searchParams.get("start-date")),
			end: Number(url.searchParams.get("end-date")),
		}));
		expect(first.end - first.start).toBe(30 * 86400);
		// The last week is read again, because banks post late.
		expect(Math.round((first.end - second.start) / 86400)).toBe(7);
		// A connection from before accounts had their own progress goes on too.
		await f.kit.db.update(s.bankFeed).set({ progress: {} });
		f.simplefin.asked.length = 0;
		await f.sync();
		expect(
			Math.round(
				Date.now() / 86400000 -
					Number(f.simplefin.asked[0].searchParams.get("start-date")) / 86400,
			),
		).toBeLessThanOrEqual(8);
		expect(await f.held()).toHaveLength(4);
	}));

it("turns a pending line into the posted one, whatever ID and amount it posts with", () =>
	feed(async (f) => {
		const { db, a } = f.kit;
		await f.connect();
		const pending = (id: string, amount: string, text: string) =>
			line(id, day(3), amount, text, true);
		f.simplefin.next = answer({
			checking: [
				pending("P-1", "-40.00", "MAPLE DINER"),
				pending("P-2", "-15.00", "POS HOLD GARDEN SHOP"),
				pending("P-3", "-1.00", "FUEL HOLD"),
			],
		});
		await f.sync();
		const before = await f.held();
		expect(before.every((row) => row.pending)).toBe(true);
		const entry = await f.post(day(3), -4000, "Diner");
		const [registerLine] = await db
			.select()
			.from(s.journalLines)
			.where(eq(s.journalLines.entryId, entry));
		// Nothing can be matched or recorded until the bank posts the line.
		await expect(
			db.transaction((tx) =>
				changeLine(tx, a, {
					action: "match",
					transactionId: before[0].id,
					lineIds: [registerLine.id],
				}),
			),
		).rejects.toThrow(/Wait until the bank posts/);
		const posted = answer({
			checking: [
				line("P-1", day(2), "-46.00", "MAPLE DINER"),
				line("T-9", day(1), "-15.00", "GARDEN SHOP 0012"),
			],
		});
		f.simplefin.next = posted;
		await f.sync();
		const settled = async () =>
			(await f.held()).map((row) => [
				before.find((item) => item.id === row.id)?.description,
				row.cents,
				row.pending,
				row.resolution,
			]);
		expect(await settled()).toEqual([
			["FUEL HOLD", -100, true, "excluded"],
			["MAPLE DINER", -4600, false, null],
			["POS HOLD GARDEN SHOP", -1500, false, null],
		]);
		// A line that left the list and comes back counts again, also as posted.
		f.simplefin.next = answer({
			checking: [pending("P-3", "-1.00", "FUEL HOLD")],
		});
		await f.sync();
		expect((await settled())[0]).toEqual(["FUEL HOLD", -100, true, null]);
		f.simplefin.next = posted;
		await f.sync();
		expect((await settled())[0]).toEqual(["FUEL HOLD", -100, true, "excluded"]);
		f.simplefin.next = answer({
			checking: [line("P-3", day(1), "-38.20", "FUEL")],
		});
		await f.sync();
		expect(await f.held()).toHaveLength(3);
		expect(await settled()).toContainEqual(["FUEL HOLD", -3820, false, null]);
		// Nothing was posted or matched by any of this.
		expect(await db.select().from(s.journalEntries)).toHaveLength(1);
		expect(await db.select().from(s.bankMatches)).toHaveLength(0);
	}));

it("knows a line from a file and from the feed as one, in either order", () =>
	feed(async (f) => {
		await f.connect();
		const row = (on: string, cents: number, description: string) => ({
			occurredOn: on,
			cents,
			description,
			externalId: null,
			pending: false,
		});
		const charge = (id: string) => line(id, day(9), "-5.00", "SERVICE CHARGE");
		f.simplefin.next = answer({
			checking: [
				charge("T-1"),
				charge("T-2"),
				line("T-3", day(8), "300.00", "MOBILE DEPOSIT"),
				line("T-4", day(7), "-90.00", "CHECK 1041"),
				line("T-5", day(6), "-20.00", "TOLEDO"),
			],
		});
		await f.sync();
		await f.upload([
			row(day(9), -500, "Service charge"),
			row(day(9), -500, "Service charge"),
			row(day(8), 30000, "Deposit ref 77"),
			row(day(7), -9000, "Check 1042"),
			row(day(6), -2000, "POS DEBIT 88"),
			row(day(4), -800, "Stamps"),
		]);
		const rows = await f.held();
		// Another check number is another check. Wording that shares nothing is
		// left to a person, and counts for nothing until then.
		expect(rows.filter((item) => !item.candidateId)).toHaveLength(7);
		expect(
			rows.filter((item) => item.candidateId).map((item) => item.description),
		).toEqual(["POS DEBIT 88"]);
		// The feed then lists the day the file already had.
		f.simplefin.next = answer({
			checking: [
				line("T-6", day(4), "-8.00", "STAMPS"),
				charge("T-1"),
				charge("T-2"),
			],
		});
		await f.sync();
		await f.sync();
		expect(await f.held()).toHaveLength(8);
		const seen = await f.kit.db
			.select({ format: s.statementImports.format })
			.from(s.statementRows)
			.innerJoin(
				s.statementImports,
				eq(s.statementImports.id, s.statementRows.importId),
			)
			.where(
				eq(
					s.statementRows.transactionId,
					rows.find((item) => item.description === "Stamps")?.id ?? "",
				),
			);
		expect(seen.map((item) => item.format).sort()).toEqual(["csv", "feed"]);
	}));

it("compares the bank's balance with the register to the cent and posts nothing", () =>
	feed(async (f) => {
		const { db, a } = f.kit;
		await f.connect();
		await f.post(day(9), 100000, "Deposit 1");
		await f.post(day(6), -2500, "Check 1043");
		await f.post(day(0), 700, "After the bank's balance");
		f.simplefin.next = answer(
			{
				checking: [
					line("T-1", day(9), "1000.00", "DEPOSIT"),
					line("T-2", day(5), "-12.34", "CARD 1"),
					line("T-3", day(2), "-7.00", "CARD 2", true),
				],
			},
			{ balance: "987.66" },
		);
		await f.sync();
		const compared = async () =>
			(await readFinance(a, db)).balances[f.checking];
		const first = await compared();
		expect(first).toMatchObject({
			bank: 98766,
			register: 97500,
			notInRegister: { count: 2, cents: 98766 },
			notAtBank: { count: 2, cents: 97500 },
			pending: { count: 1, cents: -700 },
		});
		expect(explain(first)).toEqual({
			difference: 1266,
			rest: 0,
			pendingCounted: false,
		});
		// One cent more cannot be explained, and stays visible.
		f.simplefin.next = answer({}, { balance: "987.67" });
		await f.sync();
		expect(explain(await compared())?.rest).toBe(1);
		// This bank takes the pending line off its balance.
		f.simplefin.next = answer(
			{ checking: [line("T-3", day(2), "-7.00", "CARD 2", true)] },
			{ balance: "980.66" },
		);
		await f.sync();
		expect(explain(await compared())).toEqual({
			difference: 566,
			rest: 0,
			pendingCounted: true,
		});
		expect(await db.select().from(s.journalEntries)).toHaveLength(3);
		expect(await db.select().from(s.bankMatches)).toHaveLength(0);
		// An accountant without the right to correct still sees the difference.
		const reader = await f.kit.operator(["accounting.view"]);
		expect((await readFinance(reader, db)).balances[f.checking].bank).toBe(
			98066,
		);
		await expect(readFinance(await f.kit.operator([]), db)).rejects.toThrow();
		const { pending } = await previewStatement(
			a,
			{
				bankId: f.checking,
				startsOn: day(20),
				endsOn: day(1),
				opening: 0,
				closing: 98766,
			},
			db,
		);
		expect(pending).toBe(1);
	}));

it("asks for a new connection when the authentication secret changed", () =>
	feed(async (f) => {
		await f.connect(day(20), true);
		const original = env.BETTER_AUTH_SECRET;
		f.simplefin.asked.length = 0;
		Object.assign(env, { BETTER_AUTH_SECRET: `${original}-rotated` });
		try {
			expect(await f.status()).toMatchObject({
				failure: "reconnect",
				choices: [],
				notices: [{ text: expect.stringContaining("authentication secret") }],
			});
			expect(await f.scheduled()).toEqual({ updated: false });
			expect(await f.scheduled()).toEqual({ updated: false });
			expect(f.simplefin.asked).toHaveLength(0);
			expect(
				(await f.kit.db.select().from(s.notifications)).map((row) => row.title),
			).toEqual(["Bank feed: reconnect needed"]);
			const { id } = await f.status();
			await f.configure({
				operation: "connect",
				setup,
				startedOn: day(20),
				connectionId: id,
			});
			expect((await f.status()).choices).toHaveLength(2);
		} finally {
			Object.assign(env, { BETTER_AUTH_SECRET: original });
		}
	}));

it("never lets the access or the setup token out", () =>
	feed(async (f) => {
		const { db } = f.kit;
		const said: string[] = [];
		const write = process.stdout.write.bind(process.stdout);
		process.stdout.write = ((chunk: string | Uint8Array) => {
			said.push(Buffer.from(chunk).toString());
			return true;
		}) as typeof process.stdout.write;
		const attempt = async (work: () => Promise<unknown>) => {
			try {
				said.push(JSON.stringify((await work()) ?? null));
			} catch (error) {
				let at: unknown = error;
				for (; at instanceof Error; at = at.cause)
					said.push(String(at), at.stack ?? "", JSON.stringify(at));
			}
		};
		try {
			getLogger().error({}, "Log capture works");
			const connect = async () =>
				f.configure({
					operation: "connect",
					setup,
					startedOn: day(20),
					connectionId: (await feedStatus(f.kit.a, db))?.id ?? null,
				});
			f.simplefin.down = true;
			await attempt(connect);
			f.simplefin.down = false;
			f.simplefin.next = `not JSON ${accessUrl}`;
			await attempt(connect);
			await attempt(() => f.connect(day(20), true));
			f.simplefin.next = answer(
				{
					checking: [line("T-1", day(3), "-1.00")],
				},
				{
					errlist: [
						{ code: "gen.", msg: `Could not use ${accessUrl} or ${secret}` },
					],
				},
			);
			await attempt(() => f.connect(day(20), true));
			await attempt(() => f.scheduled());
			f.simplefin.down = true;
			await attempt(() => f.scheduled());
			await attempt(f.status);
		} finally {
			process.stdout.write = write;
		}
		const stored = await Promise.all([
			db.select().from(s.auditEvents),
			db.select().from(s.notifications),
			db.select().from(s.bankFeed),
			db.select().from(s.statementImports),
		]);
		expect(stored[0].length).toBeGreaterThan(2);
		expect(stored[1].length).toBeGreaterThan(0);
		const everything = said.join("\n") + JSON.stringify(stored);
		expect(everything).toContain("Log capture works");
		for (const hidden of [
			secret,
			claimPath,
			setup,
			Buffer.from(`treasurer:${secret}`).toString("base64"),
		])
			expect(everything).not.toContain(hidden);
	}));

it("sets a zero line of an uploaded file aside and imports the rest", () =>
	feed(async (f) => {
		await f.connect();
		f.simplefin.next = answer({
			checking: [line("T-1", day(8), "0.00", "STATEMENT MAILED")],
		});
		await f.sync();
		const mapping = {
			date: "Date",
			description: "Description",
			amount: "Amount",
			order: "iso" as const,
		};
		const csv = [
			"Date,Description,Amount",
			`${day(8)},Statement mailed,0.00`,
			`${day(7)},Rate change,$0.00`,
			`${day(6)},Stamps,-8.00`,
		].join("\n");
		await f.uploadFile(csv, mapping);
		expect(summary(await f.held())).toEqual([[day(6), -800, false, null]]);
		const shown = async () =>
			(await f.exceptions()).map((row) => [row.reason, row.description]);
		// The memo the feed already showed is not shown again.
		expect(await shown()).toEqual([
			["zero", "STATEMENT MAILED"],
			["zero", "Rate change"],
		]);
		const date = (on: string) => on.replaceAll("-", "");
		await f.uploadFile(`OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX><SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>${date(day(0))}<LANGUAGE>ENG</SONRS></SIGNONMSGSRSV1><BANKMSGSRSV1><STMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS><STMTRS><CURDEF>USD<BANKACCTFROM><BANKID>1<ACCTID>4321<ACCTTYPE>CHECKING</BANKACCTFROM><BANKTRANLIST><DTSTART>${date(day(9))}<DTEND>${date(day(1))}<STMTTRN><TRNTYPE>OTHER<DTPOSTED>${date(day(5))}<TRNAMT>0.00<FITID>F1<NAME>Address changed</STMTTRN><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>${date(day(4))}<TRNAMT>-5.00<FITID>F2<NAME>Service charge</STMTTRN></BANKTRANLIST><LEDGERBAL><BALAMT>0<DTASOF>${date(day(1))}</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`);
		expect(await shown()).toContainEqual(["zero", "Address changed"]);
		expect((await f.held()).map((row) => row.cents)).toEqual([-800, -500]);
		// An empty amount is a mistake in the file or the chosen columns.
		await expect(
			f.uploadFile(`Date,Description,Amount\n${day(3)},Stamps,`, mapping),
		).rejects.toThrow(/row 2/);
	}));

it("sets aside only unused feed lines from before the first day", () =>
	feed(async (f) => {
		const { db, a } = f.kit;
		await f.connect(day(28));
		f.simplefin.next = answer({
			checking: [
				line("T-1", day(27), "-1.00", "Early one"),
				line("T-2", day(26), "-2.00", "Early two"),
				line("T-3", day(25), "-3.00", "Matched"),
				line("T-4", day(24), "-4.00", "Also in a file"),
				line("T-5", day(23), "-5.00", "Decided"),
				line("T-6", day(5), "-6.00", "In range"),
			],
		});
		await f.sync();
		const held = await f.held();
		const id = (text: string) =>
			held.find((row) => row.description === text)?.id ?? "";
		const entry = await f.post(day(25), -300, "Check 1044");
		const [registerLine] = await db
			.select()
			.from(s.journalLines)
			.where(eq(s.journalLines.entryId, entry));
		await db.transaction((tx) =>
			changeLine(tx, a, {
				action: "match",
				transactionId: id("Matched"),
				lineIds: [registerLine.id],
			}),
		);
		await f.upload([
			{
				occurredOn: day(24),
				cents: -400,
				description: "Also in a file",
				externalId: null,
				pending: false,
			},
		]);
		await db.transaction((tx) =>
			changeLine(tx, a, {
				action: "dismiss",
				transactionIds: [id("Decided")],
				reason: "Another account",
			}),
		);
		await db.update(s.bankFeed).set({ startedOn: day(10) });
		const { id: connectionId } = await f.status();
		const early = async () => (await readFinance(a, db)).early;
		expect((await early()).map((row) => row.description)).toEqual([
			"Early one",
			"Early two",
		]);
		const before = await f.held();
		const trim = (...texts: string[]) => ({
			operation: "trim" as const,
			connectionId,
			transactionIds: texts.map(id),
		});
		// One line that does not qualify refuses the whole choice.
		for (const other of ["Matched", "Also in a file", "Decided", "In range"])
			await expect(f.configure(trim("Early one", other))).rejects.toThrow(
				/Nothing was set aside/,
			);
		await expect(
			configure(
				await f.kit.operator(["accounting.view"]),
				trim("Early one"),
				f.io,
			),
		).rejects.toThrow(/Access unavailable/);
		expect(await f.held()).toEqual(before);
		await f.configure(trim("Early one", "Early two"));
		expect(await early()).toEqual([]);
		const after = await f.held();
		expect(after.filter((row) => row.resolution === "excluded")).toHaveLength(
			3,
		);
		const changed = ["Early one", "Early two"].map(id);
		expect(after.filter((row) => !changed.includes(row.id))).toEqual(
			before.filter((row) => !changed.includes(row.id)),
		);
		const events = await db.select().from(s.auditEvents);
		expect(
			events.find((row) => row.action === "accounting.feed.trim")?.metadata,
		).toMatchObject({ lines: 2 });
		expect(
			events.filter((row) => row.action === "accounting.transaction.dismiss"),
		).toHaveLength(3);
		expect(await db.select().from(s.journalEntries)).toHaveLength(1);
		await db.transaction((tx) =>
			changeLine(tx, a, { action: "restore", transactionId: id("Early one") }),
		);
		expect(await early()).toHaveLength(1);
	}));

it("tells only somebody who may still manage the feed", () =>
	feed(async (f) => {
		const { db, a } = f.kit;
		await f.connect(day(20), true);
		const colleague = await f.kit.operator([
			"accounting.view",
			"accounting.correct",
		]);
		await db
			.update(s.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(s.accessGrants.userId, a.userId));
		f.simplefin.status = 403;
		const id = (await feedStatus(colleague, db))?.id ?? "";
		await expect(
			configure(colleague, { operation: "sync", connectionId: id }, f.io),
		).rejects.toThrow(/Reconnect/);
		expect((await feedStatus(colleague, db))?.failure).toBe("reconnect");
		expect(await db.select().from(s.notifications)).toEqual([]);
	}));

it("limits how often somebody asks, and needs the right and the name to disconnect", () =>
	feed(async (f) => {
		const { db } = f.kit;
		const manager = await f.kit.operator([
			"accounting.view",
			"accounting.correct",
			"access.manage",
		]);
		await f.connect(day(1));
		const io = { ...f.io, limits: feedLimits };
		const { id } = await f.status();
		await f.sync();
		const asked = f.simplefin.asked.length;
		// The feed is up to date, so the next one has to wait.
		await expect(
			configure(f.kit.a, { operation: "sync", connectionId: id }, io),
		).rejects.toThrow(/refreshes by itself every morning/);
		expect(f.simplefin.asked).toHaveLength(asked);
		expect((await feedStatus(f.kit.a, db))?.use.manual).toBeGreaterThan(0);

		const disconnect = (by: typeof manager, confirmation: string) =>
			configure(
				by,
				{ operation: "disconnect", connectionId: id, confirmation },
				io,
			);
		await expect(disconnect(f.kit.a, "Checking")).rejects.toThrow(
			/manage access/,
		);
		await expect(disconnect(manager, "yes")).rejects.toThrow(/Type the name/);
		expect(await db.select().from(s.bankFeed)).toHaveLength(1);
		await disconnect(manager, (await f.status()).confirm);
		expect(await db.select().from(s.bankFeed)).toEqual([]);
	}));
