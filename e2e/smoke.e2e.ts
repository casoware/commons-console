import { expect, test } from "@playwright/test";

test("public landing and protected return-after-login", async ({ page }) => {
	await page.goto("/app/security?view=devices");
	await expect(page).toHaveURL(
		"/sign-in?redirect=%2Fapp%2Fsecurity%3Fview%3Ddevices",
	);
	await expect(page.getByRole("heading", {name:"Sign in"})).toBeVisible();
 await expect(page.getByLabel("Email address")).toBeVisible();
 await page.getByLabel("Email address").fill("nobody@example.test");
 await page.getByRole("button", {name:"Continue"}).click();
 await expect(page.getByRole("button", {name:"Email me a sign-in link"})).toBeVisible();
 await expect(page.getByRole("button", {name:"Email me a 6-digit code"})).toBeVisible();
 await page.getByRole("button", {name:"Use my password"}).click();
 await expect(page.getByLabel("Password", {exact:true})).toBeVisible();
 await page.getByRole("button", {name:"Forgot password?"}).click();
 await expect(page.getByRole("heading",{name:"Reset your password"})).toBeVisible();
});

test("request IDs and safe readiness metadata", async ({ request }) => {
	for (const id of ["e2e.safe-request", "bad request id", "a".repeat(65)]) {
		const response = await request.get("/api/health?token=never-log-me", { headers: { "X-Request-ID": id } });
		expect(response.ok()).toBe(true);
		const returned = response.headers()["x-request-id"];
		if (id === "e2e.safe-request") expect(returned).toBe(id);
		else expect(returned).toMatch(/^[a-f0-9-]{36}$/);
		const body = await response.json();
		expect(body).toMatchObject({ status: "ok", checks: { database: "ok" } });
		expect(body.service).toBeTruthy();
		expect(body.version).toBeTruthy();
		expect(body.revision).toBeTruthy();
		expect(JSON.stringify(body)).not.toMatch(/postgresql|password|"stack"\s*:|never-log-me/);
	}
});

test("sample pages and integration endpoints are absent from the application", async ({request})=>{
 for(const path of ["/app/projects","/app/payments","/app/transfers","/rich-text-test","/charts-test","/api/transfers-download"]){
  const response=await request.get(path,{maxRedirects:0})
  expect(response.status(),path).toBe(404)
 }
 for(const path of ["/api/transfers-stage","/api/integrations/stripe/listPayments"]){
  const response=await request.post(path,{maxRedirects:0})
  expect([404,405],path).toContain(response.status())
 }
})
