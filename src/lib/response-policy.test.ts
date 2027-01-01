import { expect, it } from "vitest";
import { bodyLimit } from "./request-policy";
import { pagePolicy, protectHeaders } from "./response-policy";

const after = (headers: Record<string, string>, path = "/", secure = false) => {
	const result = new Headers(headers);
	protectHeaders(result, { path, secure });
	return result;
};

it("lets no shared cache keep a page, an answer or a download", () => {
	for (const [cache, kept] of [
		[undefined, "private, no-store"],
		["no-cache", "private, no-store"],
		["public, max-age=60", "private, no-store"],
		["private, no-cache", "private, no-cache"],
		["no-store", "no-store"],
	]) {
		const headers: Record<string, string> = { ETag: '"1"' };
		if (cache) headers["Cache-Control"] = cache;
		expect(after(headers, "/api/documents").get("Cache-Control")).toBe(
			kept ?? null,
		);
	}
	const asset = after(
		{ ETag: '"1"', "Cache-Control": "public, max-age=31536000, immutable" },
		"/assets/app.js",
	);
	expect(asset.get("Cache-Control")).toContain("public");
	expect(asset.get("X-Content-Type-Options")).toBe("nosniff");
	const cookie = after({ ETag: '"1"', "Set-Cookie": "a=b" }, "/assets/app.js");
	expect(cookie.get("Cache-Control")).toBe("private, no-store");
});

it("keeps a page's own policy and sets HSTS only over HTTPS", () => {
	const policy = pagePolicy("abc");
	const page = after({ "Content-Security-Policy": policy }, "/", true);
	expect(page.get("Content-Security-Policy")).toBe(policy);
	expect(policy).toContain("script-src 'self' 'nonce-abc'");
	expect(/script-src[^;]*'unsafe-(inline|eval)'/.test(policy)).toBe(false);
	expect(page.get("Strict-Transport-Security")).toBe("max-age=31536000");
	const plain = after({ "Strict-Transport-Security": "max-age=1" }, "/api/x");
	expect(plain.has("Strict-Transport-Security")).toBe(false);
	expect(plain.get("Content-Security-Policy")).toContain("default-src 'none'");
});

it("gives a visitor little room in a request", () => {
	const session = "x=1; __Secure-better-auth.session_token=abc";
	expect(bodyLimit("/_serverFn/abc", null)).toBe(64 * 1024);
	expect(bodyLimit("/api/documents", "x=1")).toBe(64 * 1024);
	expect(bodyLimit("/api/auth/sign-in/email", session)).toBe(64 * 1024);
	expect(bodyLimit("/api/forms", null)).toBeGreaterThan(16 * 1024 * 1024);
	expect(bodyLimit("/api/documents", session)).toBeGreaterThan(
		16 * 1024 * 1024,
	);
});
