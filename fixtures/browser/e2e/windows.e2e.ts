import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { openPool, put, signIn } from "../person";

const pool = openPool();
test.afterAll(() => pool.end());
const ready = (page: Page) =>
	expect(page.getByRole("combobox", { name: "Color mode" })).toBeEnabled();

test("a payment recorded in a window is there after a reload, and a wrong amount saves nothing", async ({
	page,
	context,
	baseURL,
}) => {
	const actor = await signIn(
		pool,
		context,
		baseURL as string,
		"Sample Treasurer",
		["accounting.view", "accounting.post"],
	);
	test.setTimeout(120000);
	await pool.query(
		`insert into association (singleton,administrator_id,accepted_at,display_name,remittance_address)
 values (true,$1,now(),'Maple Hollow Homeowners Association','1 Maple Hollow') on conflict do nothing`,
		[actor],
	);
	const only = randomUUID().slice(0, 8);
	const { id: fund } = await put(pool, "fund", {
		code: `W${only}`,
		name: "Window fund",
		kind: "operating",
	});
	for (const [purpose, kind] of [
		["undeposited", "asset"],
		["receivables", "asset"],
		["unapplied", "liability"],
	]) {
		const { id } = await put(pool, "ledger_account", {
			code: `${purpose}-${only}`,
			name: purpose,
			kind,
		});
		await put(pool, "posting_mapping", { fund_id: fund, purpose, account_id: id });
	}
	const year = new Date().getFullYear();
	await pool.query(
		`insert into fiscal_period (starts_on,ends_on,year_end) select $1,$2,$2
 where not exists (select 1 from fiscal_period where starts_on<=$2 and ends_on>=$1)`,
		[`${year - 1}-01-01`, `${year + 1}-12-31`],
	);
	await pool.query(
		`insert into billing_policy (revision,settings,actor_id) values (1,$1,$2) on conflict do nothing`,
		[
			{
				order: "oldest",
				terms: "",
				title: "Annual assessment",
				prefix: "MH-",
				partial: true,
				instructions: "",
			},
			actor,
		],
	);
	const { id: payer } = await put(pool, "person", {
		id: randomUUID(),
		name: `Payer ${only}`,
		kind: "individual",
		created_by: actor,
	});
	const receipts = async () =>
		(
			await pool.query("select credit_delta from billing_receipt where payer_id=$1", [
				payer,
			])
		).rows.map((row) => Number(row.credit_delta));

	await page.goto("/app/billing?view=payments");
	await ready(page);
	await page
		.getByRole("main")
		.getByRole("button", { name: "Record payment or correction" })
		.click();
	const window = page.getByRole("dialog", {
		name: "Record payment or correction",
	});
	await window.getByLabel("Method").selectOption("check");
	await window.getByLabel("Payer").selectOption(payer);
	await window.getByRole("combobox", { name: "Fund" }).selectOption(fund);
	const today = new Date().toLocaleDateString("en-CA", {
		timeZone: "America/New_York",
	});
	await window.getByLabel("Received").fill(today);
	await window.getByLabel("Posted").fill(today);
	await window.getByLabel(/^Check number/).fill(`Check ${only}`);
	await window.getByLabel("Amount (USD)").fill("25.0x");
	await window.getByRole("button", { name: "Record transaction" }).click();
	await expect(window.getByRole("alert")).toBeVisible();
	expect(await receipts()).toEqual([]);

	await window.getByLabel("Amount (USD)").fill("25.00");
	await window.getByRole("button", { name: "Record transaction" }).click();
	await expect(window).toHaveCount(0);
	expect(await receipts()).toEqual([2500]);
	await page.reload();
	await expect(page.getByRole("main").getByText(`Check ${only}`)).toBeVisible();
});

test("a change that the server refuses says so in its window", async ({
	page,
	context,
	baseURL,
}) => {
	const actor = await signIn(
		pool,
		context,
		baseURL as string,
		"Sample Operator",
		["operations.view", "operations.manage"],
	);
	await page.goto("/app/operations?view=contacts");
	await ready(page);
	await page.getByRole("main").getByRole("button", { name: "Assign", exact: true }).first().click();
	const window = page.getByRole("dialog");
	const contact = window.getByRole("combobox", { name: "Contact" });
	await contact.selectOption(actor);
	// The right ends while the window is open.
	await pool.query(
		"update access_grant set revoked_at=now() where user_id=$1 and action='operations.manage'",
		[actor],
	);
	await window.getByRole("button", { name: "Assign responsibility" }).click();
	await expect(window.getByRole("alert")).toBeVisible();
	await expect(contact).toHaveValue(actor);
});
