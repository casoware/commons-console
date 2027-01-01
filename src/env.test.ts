import { describe, expect, it } from "vitest";
import { z } from "zod";
import { serverSchemaFor } from "./env";

describe("production environment validation", () => {
	it("requires explicit database, auth secret, and application URL values", () => {
		const schema = z.object(serverSchemaFor("production"));
		const result = schema.safeParse({ NODE_ENV: "production" });
		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.flatten().fieldErrors).toMatchObject({
				DATABASE_URL: expect.any(Array),
				BETTER_AUTH_SECRET: expect.any(Array),
				APP_BASE_URL: expect.any(Array),
			});
		}
	});

	it("rejects development defaults in production", () => {
		const schema = z.object(serverSchemaFor("production"));
		const result = schema.safeParse({
			NODE_ENV: "production",
			DATABASE_URL: "postgresql://starter:starter@localhost:5432/starter",
			BETTER_AUTH_SECRET: "development-only-secret-change-me-now",
			APP_BASE_URL: "http://localhost:3000",
		});
		expect(result.success).toBe(false);
		if (!result.success) {
			expect(Object.keys(result.error.flatten().fieldErrors)).toEqual([
				"DATABASE_URL",
				"BETTER_AUTH_SECRET",
				"APP_BASE_URL",
			]);
		}
	});

	it("takes only complete additional origins", () => {
		const parse = (kind: "production" | "development", value?: string) =>
			serverSchemaFor(kind).APP_ADDITIONAL_ORIGINS.safeParse(value);
		const one = "https://console.example.test",
			two = "https://192.0.2.10:3240";
		expect(parse("production").data).toEqual([]);
		expect(parse("production", "").data).toEqual([]);
		expect(parse("production", `${one}, ${two}`).data).toEqual([one, two]);
		expect(parse("development", "http://127.0.0.1:3000").success).toBe(true);
		for (const wrong of [
			"http://console.example.test",
			`${one}/`,
			`${one}/app`,
			"https://*.example.test",
			"https://consol?.example.test",
			"*",
			"console.example.test",
			"null",
		])
			expect(parse("production", wrong).success).toBe(false);
	});

	it("trusts no proxy unless told how many there are", () => {
		const parse = (value?: string) =>
			serverSchemaFor("production").TRUSTED_PROXY_HOPS.safeParse(value);
		expect(parse().data).toBe(0);
		expect(parse("1").data).toBe(1);
		for (const wrong of ["-1", "1.5", "6", "true", "10.0.0.1"])
			expect(parse(wrong).success).toBe(false);
	});
});
