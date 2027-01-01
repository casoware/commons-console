import assert from "node:assert/strict";
import { type AddressInfo, createServer } from "node:net";
import { describe, it } from "node:test";
import { validateMessage } from "@formless63/smtp-email";
import {
	type EmailConfig,
	resolveEmailConfig,
	validateEmailConfig,
} from "./config.server";
import { createEmail, type EmailMessage } from "./email.server";
import { EmailError, emailError } from "./errors.server";
import { renderPasswordEmail } from "./password.server";

const env = {
	SMTP_HOST: "localhost",
	SMTP_PORT: "1025",
	SMTP_SECURITY: "opportunistic",
	EMAIL_FROM_ADDRESS: "sender@example.test",
};
const config = resolveEmailConfig(env);
const message: EmailMessage = {
	to: [{ address: "to@example.test", name: "Recipient" }],
	subject: "Hello 世界",
	text: "Text ☕",
	html: "<p>Hello</p>",
};
describe("Email configuration and safety", () => {
	it("is lazy until an operation and closes without opening SMTP", async () => {
		const email = createEmail({} as EmailConfig);
		await assert.rejects(email.verifyEmailTransport(), {
			code: "configuration",
		});
		email.close();
		await assert.rejects(email.sendEmail(message), {
			code: "configuration",
		});
	});
	it("resolves complete explicit configuration and optional reply-to", () => {
		assert.strictEqual(config.maxRecipients, 50);
		assert.partialDeepStrictEqual(
			resolveEmailConfig({
				...env,
				SMTP_USER: "user",
				SMTP_PASSWORD: "password",
				EMAIL_REPLY_TO_ADDRESS: "reply@example.test",
				EMAIL_REPLY_TO_NAME: "Replies",
			}),
			{
				user: "user",
				replyTo: { address: "reply@example.test", name: "Replies" },
			},
		);
	});
	it("rejects partial credentials, invalid port/security/from and control characters", () => {
		for (const changes of [
			{ SMTP_USER: "user" },
			{ SMTP_PASSWORD: "password" },
			{ SMTP_PORT: "0" },
			{ SMTP_PORT: "65536" },
			{ SMTP_PORT: "1.5" },
			{ SMTP_PORT: "bad" },
			{ SMTP_SECURITY: "auto" },
			{ SMTP_SECURITY: "" },
			{ EMAIL_FROM_ADDRESS: "" },
			{ EMAIL_FROM_ADDRESS: "a@example.test\r\nBcc:x" },
			{ EMAIL_FROM_NAME: "bad\nname" },
			{ EMAIL_REPLY_TO_NAME: "no address" },
			{ EMAIL_MAX_RECIPIENTS: "101" },
			{ EMAIL_MAX_RECIPIENTS: "0" },
		])
			assert.throws(
				() => resolveEmailConfig({ ...env, ...changes }),
				EmailError,
			);
		assert.throws(() => resolveEmailConfig({}), EmailError);
	});
	it("never signs in or sends over a connection that must be encrypted but is not", async () => {
		const said: string[] = [];
		// A server without STARTTLS that would take everything else.
		const server = createServer((socket) => {
			socket.on("error", () => {});
			socket.write("220 mail.example.test\r\n");
			socket.on("data", (data) => {
				const line = data.toString("latin1");
				said.push(line);
				socket.write(
					/^EHLO/i.test(line)
						? "250-mail.example.test\r\n250 AUTH PLAIN\r\n"
						: /^STARTTLS/i.test(line)
							? "502 not available\r\n"
							: "250 ok\r\n",
				);
			});
		});
		await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
		const { port } = server.address() as AddressInfo;
		try {
			for (const security of ["starttls", "tls"] as const) {
				const email = createEmail({
					...config,
					host: "127.0.0.1",
					port,
					security,
					user: "user",
					password: "password",
				});
				await assert.rejects(email.verifyEmailTransport(), EmailError);
				await assert.rejects(email.sendEmail(message), EmailError);
				email.close();
			}
		} finally {
			server.close();
		}
		assert.ok(said.some((line) => /^STARTTLS/i.test(line)));
		assert.ok(!said.some((line) => /^(AUTH|MAIL|RCPT|DATA)/i.test(line)));
		assert.throws(
			() =>
				validateEmailConfig({
					...config,
					tls: { rejectUnauthorized: false },
				} as EmailConfig),
			EmailError,
		);
	});
	it("accepts structured text, HTML, Unicode, cc/bcc and configured sender", () => {
		for (const content of [
			{ text: "Text", html: undefined },
			{ text: undefined, html: "<p>HTML</p>" },
			{ text: "text", html: "<p>HTML</p>" },
		])
			assert.deepStrictEqual(
				validateMessage({ ...message, ...content }, config).from,
				config.from,
			);
		assert.partialDeepStrictEqual(
			validateMessage(
				{
					...message,
					cc: [{ address: "cc@example.test" }],
					bcc: [{ address: "bcc@example.test" }],
				},
				config,
			),
			{
				disableFileAccess: true,
				disableUrlAccess: true,
				attachDataUrls: false,
			},
		);
	});
	it("enforces combined UTF-8 size and exact subject boundary", () => {
		assert.doesNotThrow(() =>
			validateMessage({ ...message, subject: "x".repeat(200) }, config),
		);
		assert.throws(
			() =>
				validateMessage(
					{ ...message, text: "x".repeat(600000), html: "x".repeat(600000) },
					config,
				),
			EmailError,
		);
	});
	it("bounds input and rejects injection and unsupported content resolution", () => {
		for (const changes of [
			{ to: [] },
			{
				to: Array.from({ length: 51 }, () => ({ address: "to@example.test" })),
			},
			{ subject: "x".repeat(201) },
			{ subject: "bad\r\nheader" },
			{ text: undefined, html: undefined },
			{ text: "x".repeat(1024 * 1024 + 1) },
			{ html: "x".repeat(1024 * 1024 + 1) },
			{ to: [{ address: "bad\n@example.test" }] },
			{ to: [{ address: "ok@example.test", name: "bad\u0001" }] },
			{ replyTo: { address: "bad\r@example.test" } },
		])
			assert.throws(
				() => validateMessage({ ...message, ...changes }, config),
				EmailError,
			);
		for (const key of [
			"raw",
			"path",
			"href",
			"headers",
			"envelope",
			"attachments",
			"dkim",
			"from",
			"attachDataUrls",
		])
			assert.throws(
				() => validateMessage({ ...message, [key]: "untrusted" }, config),
				EmailError,
			);
		for (const key of ["path", "href"])
			assert.throws(
				() =>
					validateMessage(
						{
							...message,
							text: { [key]: "https://untrusted.invalid" },
						} as unknown as EmailMessage,
						config,
					),
				EmailError,
			);
	});
});
describe("Email errors and password email rendering", () => {
	it("classifies failures conservatively and serializes only safe data", () => {
		for (const [input, code, retryable] of [
			[{ responseCode: 451 }, "temporary-rejection", true],
			[{ code: "EAUTH", responseCode: 454 }, "authentication", false],
			[{ responseCode: 550 }, "permanent-rejection", false],
			[{ code: "EAUTH", responseCode: 535 }, "authentication", false],
			[{ code: "ECONNREFUSED" }, "connection", true],
			[{ code: "ECONNRESET" }, "connection", false],
			[{ code: "ETIMEDOUT" }, "timeout", false],
			[{ code: "ETLS" }, "tls", false],
			[{ code: "DEPTH_ZERO_SELF_SIGNED_CERT" }, "tls", false],
			[{ code: "EMESSAGE" }, "message", false],
			[{}, "unknown", false],
		] as const) {
			const cause = {
				...input,
				message: "password token recipient@example.test private body",
			};
			const safe = emailError(cause);
			assert.strictEqual(safe.code, code);
			assert.strictEqual(safe.retryable, retryable);
			assert.strictEqual(safe.cause, undefined);
			assert.doesNotMatch(
				JSON.stringify(safe),
				/password|token|recipient@|private body/,
			);
		}
	});
	it("escapes HTML, keeps plain text and accepts only canonical HTTP origins", () => {
		const url = "https://app.example.test/#reset=opaque&callbackURL=%2F";
		const rendered = renderPasswordEmail({
			appName: "<Starter> & Friends",
			url,
			appBaseUrl: "https://app.example.test",
		});
		assert.ok(rendered.text.includes(url));
		assert.ok(rendered.html.includes("&lt;Starter&gt; &amp; Friends"));
		assert.ok(rendered.html.includes("&amp;callbackURL"));
		assert.doesNotMatch(rendered.html, /<img|<style|<script/);
		for (const unsafe of [
			"https://evil.invalid/",
			"javascript:alert(1)",
			"https://user:pass@app.example.test/",
		])
			assert.throws(
				() =>
					renderPasswordEmail({
						appName: "Starter",
						url: unsafe,
						appBaseUrl: "https://app.example.test",
					}),
				EmailError,
			);
	});
});
