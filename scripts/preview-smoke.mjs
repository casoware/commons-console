import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { chromium } from "@playwright/test";
import { freePort, waitForMailpit } from "./email-dev.ts";
import { api, captured } from "./email-mailpit.ts";

const project = `preview-smoke-${randomUUID()}`;
const port = await freePort();
const env = {
	...process.env,
	PREVIEW_AUTH_SECRET: randomBytes(32).toString("hex"),
	PREVIEW_DB_PASSWORD: randomBytes(32).toString("hex"),
	PREVIEW_PORT: String(port),
	PREVIEW_BASE_URL: `http://127.0.0.1:${port}`,
	MAILPIT_UI_PORT: String(await freePort()),
	MAILPIT_SMTP_PORT: String(await freePort()),
};
if (!env.PREVIEW_IMAGE)
	throw new Error("Set PREVIEW_IMAGE to the locally built CI image");

function compose(command, input, capture = false) {
	const result = spawnSync(
		"docker",
		[
			"compose",
			"-p",
			project,
			"-f",
			"compose.preview.yaml",
			"-f",
			"compose.email.yaml",
			...command,
		],
		{ env, input, stdio: input || capture ? "pipe" : "inherit" },
	);
	if (result.status !== 0)
		throw new Error(`Preview command failed: ${command[0]}`);
	return result.stdout?.toString().trim();
}

async function verifyDocuments(page) {
	// Adding documents needs a dated right, which the provisioned account lacks.
	sql(`INSERT INTO access_grant (role, action, user_id, ends_at)
 SELECT 'board', 'documents.correct', id, now() + interval '1 day'
 FROM "user" WHERE email = 'preview-smoke@example.test';`);
	await page.goto(`${env.PREVIEW_BASE_URL}/app/documents`);
	const name = "test-minutes.txt";
	const versions = ["original minutes", "corrected minutes"];
	for (const [index, content] of versions.entries()) {
		const file = {
			name,
			mimeType: "text/plain",
			buffer: Buffer.from(content),
		};
		if (index) {
			// Attached, not visible: the label around it is the control.
			const input = page.getByLabel("New version", { exact: true });
			await input.waitFor({ state: "attached" });
			await input.setInputFiles(file);
		} else {
			const [chooser] = await Promise.all([
				page.waitForEvent("filechooser"),
				page.getByRole("button", { name: "Add files", exact: true }).click(),
			]);
			await chooser.setFiles(file);
			await page.getByRole("link", { name, exact: true }).click();
		}
		await page
			.getByRole("link", { name: `Download version ${index + 1}`, exact: true })
			.waitFor();
	}
	let versionUrl;
	for (const [index, content] of versions.entries()) {
		const link = page.getByRole("link", {
			name: `Download version ${index + 1}`,
			exact: true,
		});
		versionUrl = await link.getAttribute("href");
		const [download] = await Promise.all([
			page.waitForEvent("download"),
			link.click(),
		]);
		if (
			download.suggestedFilename() !== name ||
			(await readFile(await download.path(), "utf8")) !== content
		)
			throw new Error("Document version mismatch");
	}
	if (!versionUrl) throw new Error("Missing document URL");
	const denied = await fetch(new URL(versionUrl, env.PREVIEW_BASE_URL));
	if (
		denied.status !== 401 ||
		denied.headers.has("content-disposition") ||
		(await denied.arrayBuffer()).byteLength !== 0
	)
		throw new Error("Anonymous document access must be denied");
}

// Only the disposable preview database receives these records.
function sql(statement) {
	return compose(
		[
			"exec",
			"-T",
			"postgres",
			"psql",
			"-X",
			"-v",
			"ON_ERROR_STOP=1",
			"-qAt",
			"-U",
			"preview",
			"-d",
			"preview",
		],
		statement,
	);
}

// Exercise the producer loaded by Start, separate from the runtime worker.
async function submitForm(page) {
	const id = randomUUID();
	const field = {
		id: randomUUID(),
		type: "text",
		label: "Request",
		required: true,
		choices: [],
		when: null,
	};
	const reference = sql(
		`INSERT INTO publication
 (id,family_id,revision,section,title,body,email,audience,fields,created_by,reviewed_by,reviewed_at,published_by,published_at)
 SELECT '${id}', '${id}', 1, 'form', 'Preview request', '', '', 'signed', '${JSON.stringify([field])}', id, id, now(), id, now()
 FROM "user" WHERE email = 'preview-smoke@example.test';
SELECT reference FROM record_reference WHERE record_id = '${id}';`,
	);
	await page.goto(`${env.PREVIEW_BASE_URL}/forms/${reference}`);
	await page.getByLabel(/Request/).fill("Preview");
	await page.getByRole("button", { name: "Submit form" }).click();
	await page.getByRole("heading", { name: "Submission received" }).waitFor();
}

async function verifyRestart(up) {
	compose(["stop", "app"]);
	const code = compose(
		["ps", "--all", "--format", "{{.ExitCode}}", "app"],
		undefined,
		true,
	);
	if (code !== "0")
		throw new Error("Application did not drain and exit cleanly");
	compose(up);
	const inbox = `http://127.0.0.1:${env.MAILPIT_UI_PORT}`;
	const deadline = Date.now() + 20_000;
	do {
		const response = await api(inbox, "messages");
		const { messages } = await response.json();
		const receipts = messages.filter(
			(item) =>
				item.Subject.startsWith("Your submission to ") &&
				item.To.some((to) => to.Address === "preview-smoke@example.test"),
		);
		if (receipts.length === 1) return;
		if (receipts.length > 1) throw new Error("Duplicate form receipt");
		await new Promise((resolve) => setTimeout(resolve, 250));
	} while (Date.now() < deadline);
	throw new Error("Queued form receipt missing after restart");
}

async function verifyAccount() {
	const email = "preview-smoke@example.test";
	const inbox = `http://127.0.0.1:${env.MAILPIT_UI_PORT}`;
	await waitForMailpit(inbox);
	// A new installation sends mail to nobody else until somebody allows it.
	sql(`UPDATE mail_restriction SET addresses = ARRAY['${email}'];`);
	compose(
		["exec", "-T", "app", "node", ".output/provision-account.mjs"],
		JSON.stringify({ name: "Test account", email }),
	);
	const mail = await captured(inbox, (item) =>
		item.To.some((to) => to.Address === email),
	);
	const link = mail.Text.match(/https?:\/\/[^\s<>"']+/)?.[0];
	if (!link || !link.startsWith(`${env.PREVIEW_BASE_URL}/sign-in#reset=`))
		throw new Error("Expected a local account setup link");
	const token = new URLSearchParams(new URL(link).hash.slice(1)).get("reset");
	const password = randomBytes(24).toString("hex");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		// A page, because the policy of other responses lets no script fetch.
		await page.goto(`${env.PREVIEW_BASE_URL}/sign-in`);
		// Use the browser's cookie jar without putting setup URLs or secrets in logs.
		const auth = (path, body) =>
			page.evaluate(
				async ({ path, body }) => {
					const response = await fetch(
						`/api/auth/${path}`,
						body && {
							method: "POST",
							headers: { "Content-Type": "application/json" },
							body: JSON.stringify(body),
						},
					);
					if (!response.ok)
						throw new Error(`Auth ${path} failed (${response.status})`);
					return response.json();
				},
				{ path, body },
			);
		await auth("reset-password", { token, newPassword: password });
		await auth("sign-in/email", { email, password });
		if ((await auth("get-session"))?.user?.twoFactorEnabled !== false)
			throw new Error("Expected pending enrollment");
		// Changing how an account signs in needs more than its password.
		await auth("email-otp/send-verification-otp", { email, type: "sign-in" });
		const message = await captured(inbox, (item) =>
			item.Subject.startsWith("Sign in to"),
		);
		await auth("sign-in/email-otp", {
			email,
			otp: message.Text.match(/\b\d{6}\b/)?.[0],
		});
		const { totpURI, backupCodes } = await auth("two-factor/enable", {
			password,
		});
		const secret = base32.decode(new URL(totpURI).searchParams.get("secret"));
		await auth("two-factor/verify-totp", {
			code: await createOTP(secret).totp(),
		});
		await auth("sign-out", {});
		const challenge = await auth("sign-in/email", { email, password });
		if (!challenge.twoFactorRedirect || (await auth("get-session"))?.user)
			throw new Error(
				"Expected a second-factor challenge before session creation",
			);
		await auth("two-factor/verify-backup-code", { code: backupCodes[0] });
		const session = await auth("get-session");
		if (session?.user?.email !== email || !session.user.twoFactorEnabled)
			throw new Error("Second-factor sign-in failed");
		await verifyDocuments(page);
		await submitForm(page);
	} finally {
		await browser.close();
	}
}

try {
	const up = ["up", "-d", "--wait", "--wait-timeout", "180"];
	compose(up);
	const response = await fetch(`${env.PREVIEW_BASE_URL}/api/health`, {
		signal: AbortSignal.timeout(5000),
	});
	if (!response.ok || (await response.json()).checks.database !== "ok")
		throw new Error("Preview database health failed");
	compose(["exec", "-T", "app", "node", ".output/runtime-smoke.mjs"]);
	compose([
		"exec",
		"-T",
		"app",
		"sh",
		"-ec",
		"test $(id -u) != 0 && touch /app/private/marker",
	]);
	compose(["down"]);
	compose(up);
	compose(["exec", "-T", "app", "test", "-f", "/app/private/marker"]);
	compose(["exec", "-T", "app", "node", ".output/runtime-smoke.mjs"]);
	await verifyAccount().catch(() => {
		throw new Error("Preview account, document or form verification failed");
	});
	await verifyRestart(up);
	console.info(
		"Preview startup, jobs, second-factor sign-in, private documents and clean restart after form submission passed.",
	);
} finally {
	compose(["down", "--volumes", "--remove-orphans"]);
}
