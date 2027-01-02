import { expect, type Page, test } from "@playwright/test";
import { openPool, signIn } from "../person";

const pool = openPool();
test.afterAll(() => pool.end());
const menu = (page: Page) => page.getByRole("navigation", { name: "Workspace" });
// Anything that opens what it holds, by its own name.
const line = (page: Page, name: string) =>
	menu(page).locator("[data-line]").filter({ hasText: new RegExp(`^${name}(?![a-z])`) });

test("the menu keeps what somebody opened and works with the keyboard", async ({
	page,
	context,
	baseURL,
}) => {
	test.setTimeout(120000);
	await signIn(pool, context, baseURL as string, "Sample Treasurer", [
		"accounting.view",
		"accounting.post",
		"vendors.view",
	]);
	// Until then the page is the server's drawing, and no key does anything.
	const ready = () =>
		expect(page.getByRole("combobox", { name: "Color mode" })).toBeEnabled();
	await page.goto("/app");
	await ready();
	const money = line(page, "Money");
	await expect(money).toHaveAttribute("aria-expanded", "false");
	// What they have no right to is not there, open or closed.
	for (const hidden of ["Inbox", "Administration", "People and homes"])
		await expect(line(page, hidden)).toHaveCount(0);

	// Right opens a section and then steps into it.
	await money.focus();
	await page.keyboard.press("ArrowRight");
	await expect(money).toHaveAttribute("aria-expanded", "true");
	await page.keyboard.press("ArrowRight");
	await expect(line(page, "Accounting")).toBeFocused();
	await page.keyboard.press("ArrowDown");
	await expect(line(page, "Billing")).toBeFocused();
	await page.keyboard.press("ArrowRight");
	await expect(
		menu(page).getByRole("button", { name: "Pages of Billing" }),
	).toHaveAttribute("aria-expanded", "true");
	await page.keyboard.press("ArrowRight");
	await expect(line(page, "Receivables")).toBeFocused();
	await page.keyboard.press("End");
	await expect(line(page, "Account")).toBeFocused();
	await page.keyboard.press("Home");
	await expect(line(page, "Overview")).toBeFocused();

	// It is open after a reload, and closed once somebody closes it.
	await page.reload();
	await ready();
	await expect(line(page, "Deposits")).toBeVisible();
	await line(page, "Deposits").focus();
	await page.keyboard.press("ArrowLeft");
	await expect(line(page, "Billing")).toBeFocused();
	await page.keyboard.press("ArrowLeft");
	await expect(line(page, "Deposits")).toHaveCount(0);
	await page.reload();
	await ready();
	await expect(line(page, "Vendors")).toBeVisible();
	await expect(line(page, "Deposits")).toHaveCount(0);

	// The way to the open page shows by itself, with a mark at the page.
	await line(page, "Vendors").focus();
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/\/app\/vendors/);
	await expect(line(page, "Contracts")).toBeVisible();
	await line(page, "Contracts").click();
	await expect(page).toHaveURL(/\/app\/vendors\?view=contracts/);
	await expect(line(page, "Contracts")).toHaveAttribute("aria-current", "page");
	await expect(menu(page).locator('[aria-current="page"]')).toHaveCount(1);
});

test("a homeowner has a short menu without sections", async ({
	page,
	context,
	baseURL,
}) => {
	await signIn(pool, context, baseURL as string, "Sample Owner", []);
	await page.goto("/app");
	await expect(line(page, "My homes")).toBeVisible();
	await expect(line(page, "Documents")).toBeVisible();
	for (const hidden of ["Money", "Accounting", "Administration", "Matters"])
		await expect(line(page, hidden)).toHaveCount(0);
	await line(page, "Forms").click();
	await expect(page).toHaveURL(/\/app\/forms/);
	await expect(line(page, "Submissions")).toBeVisible();
	await expect(line(page, "Form editor")).toHaveCount(0);
});
