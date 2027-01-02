// Sign in to the restored copy through its TLS proxy, as a browser would, and
// download one document. Reads the synthetic account of the rehearsal.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createOTP } from "@better-auth/utils/otp";

const [origin, certificate, account] = process.argv.slice(2);
const tls = { ca: await readFile(certificate, "utf8") };
const { email, password, factor, file: reference, sha256 } = JSON.parse(
	await readFile(account, "utf8"),
);
const cookies = new Map<string, string>();
async function call(path: string, body?: unknown) {
	const response = await fetch(origin + path, {
		method: body ? "POST" : "GET",
		headers: {
			Origin: origin,
			"Content-Type": "application/json",
			Cookie: [...cookies].map((pair) => pair.join("=")).join("; "),
		},
		body: body ? JSON.stringify(body) : undefined,
		redirect: "manual",
		tls,
	} as RequestInit);
	for (const cookie of response.headers.getSetCookie()) {
		if (!/;\s*secure/i.test(cookie)) throw new Error("A cookie is not secure");
		const [name, ...value] = cookie.split(";")[0].split("=");
		cookies.set(name, value.join("="));
	}
	return response;
}
const signIn = await call("/api/auth/sign-in/email", { email, password });
if (!signIn.ok || !(await signIn.json()).twoFactorRedirect)
	throw new Error(`Expected the second step of the sign-in (${signIn.status})`);
const document = `/api/documents?ref=${reference}`;
if ((await call(document)).ok) throw new Error("The password alone was enough");
const second = await call("/api/auth/two-factor/verify-totp", {
	code: await createOTP(factor).totp(),
});
if (!second.ok) throw new Error(`The authenticator was refused (${second.status})`);
const file = await call(document);
const bytes = Buffer.from(await file.arrayBuffer());
if (!file.ok || createHash("sha256").update(bytes).digest("hex") !== sha256)
	throw new Error(`The document is not the saved one (${file.status})`);
console.log("Signed in through the proxy and downloaded the saved document.");
