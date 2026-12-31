import { expect, test } from "@playwright/test";

test("public landing and protected return-after-login", async ({ page }) => {
	await page.goto("/app/projects?view=recent");
	await expect(page).toHaveURL(
		"/?redirect=%2Fapp%2Fprojects%3Fview%3Drecent",
	);
	await expect(
		page.getByRole("heading", {
			name: /start with the important parts/i,
		}),
	).toBeVisible();

	for (const provider of ["GitHub", "OIDC"]) {
		const signInRequest = page.waitForRequest((request) =>
			request.url().includes("/api/auth/sign-in/social"),
		);
		await page.getByRole("button", { name: `Continue with ${provider}` }).click();
		const payload = (await signInRequest).postDataJSON();
		expect(payload.callbackURL).toBe("/app/projects?view=recent");
	}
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
