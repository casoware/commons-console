import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { actions } from "../../../src/features/access/permissions";
import { pathOf, places } from "../../../src/features/references/kinds";
import { openPool, put, signIn } from "../person";

// One record of each kind opens at an address that somebody can read, opens
// again after a reload, and shows no internal identifier anywhere.
const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const pool = openPool();
test.afterAll(() => pool.end());

async function records(actor: string, source: string) {
	const client = await pool.connect();
	const ids: Record<string, string> = {};
	const day = (days: number) => new Date(Date.now() + days * 86400000);
	const date = (days: number) => day(days).toISOString().slice(0, 10);
	const add = async (
		kind: string,
		table: string,
		row: Record<string, unknown>,
	) => {
		const { id } = await put(client, table, row);
		ids[kind] = id;
		return id;
	};
	const only = randomUUID().slice(0, 8);
	try {
		await client.query("begin");
		const home = await add("HOME", "property", {
			id: randomUUID(),
			lot_id: `L-${only}`,
			street_address: "12 Maple Way, Maple Hollow, NY 10000",
			status: "active",
			created_by: actor,
		});
		const person = await add("PER", "person", {
			id: randomUUID(),
			name: "Sample Owner",
			kind: "individual",
			created_by: actor,
		});
		const office = await add("OFF", "office", {
			title: `Secretary ${only}`,
			kind: "officer",
		});
		ids.USER = actor;
		const matter = await add("MAT", "matter", {
			actor_id: actor,
			title: "Drainage easement",
			kind: "town",
			sensitivity: "board",
			office_id: office,
			summary: "The town wants the easement recorded.",
		});
		await add("TASK", "office_task", {
			title: "File the minutes",
			year: 2026,
			office_id: office,
			due_on: date(7),
			created_by: actor,
		});

		const { id: box } = await put(client, "mailbox", {
			title: `Board ${only}`,
			kind: "Board",
			address: `board-${only}@example.test`,
		});
		for (const action of ["view", "reply", "send", "manage"])
			await put(client, "access_grant", {
				user_id: actor,
				role: "administrator",
				action: `mailbox.${action}`,
				mailbox_id: box,
			});
		const thread = await add("MAIL", "mail_thread", {
			mailbox_id: box,
			subject: "Broken gate",
		});
		await put(client, "mail_message", {
			mailbox_id: box,
			thread_id: thread,
			status: "received",
			header_id: `<${only}@example.test>`,
			sender: "owner@example.test",
			subject: "Broken gate",
			body: "The gate sticks.",
			received_at: new Date(),
		});

		const publish = {
			revision: 1,
			body: "Text",
			email: "",
			audience: "public",
			fields: [],
			created_by: actor,
			reviewed_at: new Date(),
			reviewed_by: actor,
			published_at: new Date(),
			published_by: actor,
		};
		const family = randomUUID();
		const form = await put(client, "publication", {
			...publish,
			family_id: family,
			section: "form",
			title: "Gate key",
			route_everyone: true,
		});
		ids.FORM = family;
		ids.POST = randomUUID();
		await put(client, "publication", {
			...publish,
			family_id: ids.POST,
			section: "news",
			title: "Pool opens in May",
		});
		await add("REQ", "form_submission", {
			nonce: randomUUID(),
			revision_id: form.id,
			answers: [],
			route_everyone: true,
		});
		await add("NEWS", "announcement", {
			kind: "official",
			title: "Snow removal",
			body: "Please move your cars.",
			audience: "public",
			pinned: false,
			urgent: false,
			starts_at: day(1),
			expires_at: day(9),
			created_by: actor,
		});

		const meeting = await add("MTG", "meeting", {
			title: "Annual meeting",
			kind: "annual",
			audience: "member",
			location: "Library",
			starts_at: day(20),
			ends_at: day(20.1),
			agenda: "Election",
			created_by: actor,
			approved_at: new Date(),
			approved_by: actor,
		});
		await add("RES", "meeting_resolution", {
			meeting_id: meeting,
			title: "Award the contract",
			decision: "adopted",
			rationale: "Lowest bid",
			created_by: actor,
		});
		await add("VOTE", "vote_contest", {
			meeting_id: meeting,
			meeting_revision: 1,
			family_id: randomUUID(),
			revision: 1,
			binding: false,
			rules: {
				tie: "runoff",
				joint: "either",
				opens: day(1).toISOString(),
				proxy: "substitution",
				closes: day(20).toISOString(),
				cutoff: date(0),
				quorum: 1,
				channels: ["online"],
				presence: "participation",
				authority: "Bylaws",
				threshold: { numerator: 50, comparison: "at least", denominator: 100 },
				electorate: "membership",
				denominator: "decisive",
				representatives: true,
				abstentionCounts: true,
			},
			question: {
				kind: "election",
				limit: 1,
				seats: 1,
				title: "Elect a board member",
				options: [
					{ name: "First candidate", biography: "" },
					{ name: "Second candidate", biography: "" },
				],
				description: "",
			},
			created_by: actor,
		});

		const fund = await add("FUND", "fund", {
			code: `F${only}`,
			name: "Operating",
			kind: "operating",
		});
		const account = (code: string, name: string, kind: string) =>
			add("ACCT", "ledger_account", { code: `${code}-${only}`, name, kind });
		const cash = await account("1000", "Checking", "asset");
		const dues = await account("4000", "Assessments", "income");
		const bank = await add("BANK", "bank_account", {
			actor_id: actor,
			account_id: cash,
			kind: "checking",
		});
		await add("LINE", "bank_transaction", {
			bank_id: bank,
			occurred_on: date(-3),
			cents: 7500,
			description: "Deposit",
			pending: false,
		});
		const { id: period } = await put(client, "fiscal_period", {
			starts_on: "1990-01-01",
			ends_on: "1990-12-31",
			year_end: "1990-12-31",
		});
		const entry = await add("JE", "journal_entry", {
			source_type: "manual",
			source_id: only,
			line_count: 2,
			fingerprint: only,
			kind: "manual",
			currency: "USD",
			period_id: period,
			accounting_date: "1990-06-01",
			reference: "Opening deposit",
			actor_id: actor,
		});
		for (const [position, side, id, code, name] of [
			[1, "debit", cash, "1000", "Checking"],
			[2, "credit", dues, "4000", "Assessments"],
		])
			await put(client, "journal_line", {
				entry_id: entry,
				position,
				fund_id: fund,
				fund_code: `F${only}`,
				fund_name: "Operating",
				account_id: id,
				account_code: `${code}-${only}`,
				account_name: name,
				side,
				cents: 7500,
			});

		const recipient = {
			id: person,
			name: "Sample Owner",
			email: "owner@example.test",
			address: "12 Maple Way, Maple Hollow, NY 10000",
		};
		const installments = [{ cents: 7500, dueOn: date(30) }];
		const item = {
			kind: "annual",
			quantity: 1000,
			accountId: dues,
			unitCents: 7500,
			description: "Annual assessment",
		};
		await add("INV", "invoice", {
			id: randomUUID(),
			actor_id: actor,
			fund_id: fund,
			payer_id: person,
			property_id: home,
			issue_date: date(0),
			items: [item],
			installments: installments,
			total_cents: 7500,
			fingerprint: only,
			snapshot: {
				terms: "",
				policy: {
					order: "oldest",
					terms: "",
					title: "Annual assessment",
					prefix: "MH-",
					partial: true,
					instructions: "",
				},
				delivery: "postal",
				property: "12 Maple Way",
				recipient,
				reminders: "",
				remittance: "1 Maple Hollow",
				association: "Maple Hollow Homeowners Association",
				reminderMode: "policy",
			},
		});
		await add("RUN", "assessment_run", {
			id: randomUUID(),
			actor_id: actor,
			settings: {
				kind: "annual",
				year: 2026,
				amount: 7500,
				fundId: fund,
				delivery: "postal",
				dueDates: [date(30)],
				expected: 1,
				accountId: dues,
				issueDate: date(0),
				reminders: "policy",
				exclusions: {},
				description: "Annual assessment",
			},
			preview: {
				rows: [
					{
						skip: null,
						issue: null,
						delivery: "postal",
						property: "12 Maple Way",
						recipient,
						propertyId: home,
					},
				],
				count: 1,
				total: 7500,
				fingerprint: only,
				installments,
			},
		});
		await put(client, "billing_cycle_policy", {
			revision: 1,
			settings: {
				on: null,
				homes: null,
				lead: null,
				post: false,
				again: null,
				people: [],
				statement: "",
				reminder: "",
			},
			since: date(-60),
			actor_id: actor,
		});
		await add("CYC", "billing_cycle", {
			kind: "statement",
			day: date(-5),
			made_on: date(-5),
			revision: 1,
		});
		const deposit = await add("DEP", "deposit_batch", {
			id: randomUUID(),
			bank_id: bank,
			actor_id: actor,
			entry_id: entry,
			reference: "Deposit 1",
			total_cents: 7500,
			deposited_on: date(-3),
		});
		await add("PAY", "billing_receipt", {
			id: randomUUID(),
			kind: "check",
			payer: recipient,
			amount: 7500,
			fund_id: fund,
			actor_id: actor,
			entry_id: entry,
			payer_id: person,
			reference: "Check 12",
			deposit_id: deposit,
			fingerprint: only,
			property_id: home,
			received_on: date(-4),
			credit_delta: 7500,
		});
		const period30 = { starts_on: date(-40), ends_on: date(-10) };
		await add("REC", "bank_reconciliation", {
			id: randomUUID(),
			...period30,
			digest: only,
			actor_id: actor,
			bank_id: bank,
			statement: {
				bankId: bank,
				startsOn: period30.starts_on,
				endsOn: period30.ends_on,
				opening: 0,
				closing: 0,
				matches: [],
			},
			snapshot: {
				...Object.fromEntries(
					["bank", "book", "checks", "transit", "unmatched", "adjustments"].map(
						(key) => [key, []],
					),
				),
				...Object.fromEntries(
					[
						"expected",
						"bookBalance",
						"bookVariance",
						"priorBalance",
						"openingVariance",
						"statementVariance",
					].map((key) => [key, 0]),
				),
			},
		});
		const totals = {
			cash: 0,
			assets: 0,
			equity: 0,
			income: 0,
			expenses: 0,
			liabilities: 0,
		};
		await add("CLOSE", "financial_close", {
			id: randomUUID(),
			kind: "month",
			...period30,
			digest: only,
			actor_id: actor,
			summary: totals,
			snapshot: {
				totals,
				filters: { from: period30.starts_on, to: period30.ends_on },
				privateVendors: false,
				reports: Object.fromEntries(
					"cash fees roll carry funds trial budget income ledger balance journal payable vendors deposits payments exceptions receivable reconciliation"
						.split(" ")
						.map((key) => [key, []]),
				),
			},
		});

		const vendor = await add("VEN", "vendor", {
			display_name: "Northside Snow",
			legal_name: "Northside Snow LLC",
			contacts: "",
			preferred: "",
			terms: "",
			notes: "",
			assignments: "",
		});
		await add("BID", "vendor_bid", {
			vendor_id: vendor,
			project: "Snow removal",
			scope: "All lanes",
			basis: "Season",
			cents: 250000,
			received: date(-9),
			actor_id: actor,
		});
		await add("SVC", "vendor_record", {
			vendor_id: vendor,
			kind: "insurance",
			label: "Liability certificate",
			details: "",
			effective: date(-9),
			expires: date(90),
			actor_id: actor,
		});
		await add("BILL", "payable", {
			kind: "bill",
			vendor_id: vendor,
			payee: "Northside Snow",
			invoice_number: "17",
			description: "January",
			fund_id: fund,
			account_id: dues,
			cents: 9900,
			service_date: date(-2),
			due_date: date(20),
			state: "review",
			actor_id: actor,
		});

		await add("EXP", "custody_package", {
			scope: "finance",
			actor_id: actor,
			digest: only,
			bytes: 10,
			files: 1,
			records: 1,
			from_day: date(-40),
			through_day: date(-10),
			storage_key: `custody-${randomUUID()}`,
			matters: "{}",
			versions: "{}",
		});
		ids.SRC = source;
		const run = await add("IMP", "migration_run", {
			actor_id: actor,
			source_id: source,
			segment: "violations",
			financial: false,
			snapshot: only.repeat(8),
			options: {
				sourceId: source,
				agreement: "",
				strategy: "full",
				cutover: date(-300),
				plan: { type: "records", sheet: 0, header: 0, mapping: {} },
			},
			totals: {
				rows: 1,
				debits: "0",
				archived: "0",
				attachments: 0,
				counts: { violation: 1 },
				skipped: 0,
				lots: 0,
				people: 0,
				credits: "0",
				invoices: "0",
			},
			created: {
				homes: [],
				people: [],
				links: [],
				recipients: [],
				choices: [],
				vendors: [],
				accounts: [],
				invoices: 0,
				credits: 0,
			},
		});
		await add("ARC", "archive_record", {
			run_id: run,
			row: 1,
			category: "violation",
			external: "V-1",
			day: date(-400),
			label: "Fence height",
			details: "Repaired",
		});
		await client.query("commit");
		const { rows } = await client.query<{ record_id: string; reference: string }>(
			"select record_id,reference from record_reference where record_id=any($1::text[])",
			[Object.values(ids)],
		);
		const given = new Map(rows.map((row) => [row.record_id, row.reference]));
		return {
			matter,
			of: Object.fromEntries(
				Object.entries(ids).map(([kind, id]) => [kind, given.get(id) ?? ""]),
			),
		};
	} catch (error) {
		await client.query("rollback");
		throw error;
	} finally {
		client.release();
	}
}
// Everything that somebody sees, hovers over, or copies from the page.
const shown = (page: Page) =>
	page.evaluate(() =>
		[
			location.href,
			document.title,
			document.body.innerText,
			...[...document.querySelectorAll("*")].flatMap((element) =>
				["href", "src", "title", "aria-label", "alt", "placeholder"].map(
					(name) => element.getAttribute(name) ?? "",
				),
			),
		].join("\n"),
	);
const leaks = async (page: Page) =>
	(await shown(page)).split("\n").filter((text) => uuid.test(text));

test("each record opens at a readable address, also after a reload", async ({
	page,
	context,
	baseURL,
}) => {
	test.setTimeout(600000);
	const actor = await signIn(
		pool,
		context,
		baseURL as string,
		"Sample Superuser",
		actions.filter((action) => !action.startsWith("mailbox.")),
	);
	await pool.query(
		`insert into association (singleton,administrator_id,accepted_at,display_name,remittance_address)
 values (true,$1,now(),'Maple Hollow Homeowners Association','1 Maple Hollow') on conflict do nothing`,
		[actor],
	);
	// Its page reads the file itself, so this one comes in as somebody adds it.
	const added = await context.request.post("/api/migration-source", {
		headers: {
			Origin: baseURL as string,
			"X-Label": "Prior records",
			"X-Kind": "reference",
			"X-File-Name": "letter.txt",
		},
		data: `Letter ${actor}`,
	});
	expect(added.ok()).toBe(true);
	const { of, matter } = await records(actor, (await added.json()).id);
	// Every kind that has an address has a record here.
	expect(Object.keys(of).sort()).toEqual(Object.keys(places).sort());
	const main = page.getByRole("main");
	for (const [kind, reference] of Object.entries(of))
		await test.step(`${kind} ${reference}`, async () => {
			expect(reference).toMatch(new RegExp(`^${kind}-`));
			const path = pathOf(reference) as string;
			await page.goto(path);
			for (const time of ["first", "again"]) {
				await expect.soft(
					main.getByText(reference, { exact: true }).first(),
					`${reference} ${time}`,
				).toBeVisible();
				expect.soft(new URL(page.url()).pathname).toMatch(
					new RegExp(`^${path}(/[a-z0-9-]+)?$`),
				);
				expect.soft(await leaks(page), `${reference} ${time}`).toEqual([]);
				if (time === "first") await page.reload();
			}
		});

	// From a list, and back to it.
	await page.goto("/app/matters");
	await main.getByRole("link", { name: "Drainage easement" }).click();
	await expect(page).toHaveURL(new RegExp(`/app/matters/${of.MAT}$`));
	await page.goBack();
	await expect(page).toHaveURL(/\/app\/matters$/);

	// A link in a message from before records had references.
	await page.goto(`/app/matters?matter=${matter}`);
	await expect(page).toHaveURL(new RegExp(`/app/matters/${of.MAT}$`));

	// A guess says what a record that is not theirs says.
	await context.clearCookies();
	await signIn(pool, context, baseURL as string, "Somebody Else", []);
	const answers: string[] = [];
	for (const reference of [of.MAT, "MAT-ZZZZZ"]) {
		await page.goto(pathOf(reference) as string);
		await expect(main.getByText("There is no such record")).toBeVisible();
		answers.push((await main.innerText()).replaceAll(reference, ""));
	}
	expect(answers[0]).toBe(answers[1]);
});
