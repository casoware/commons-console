import { createHttpClient, type FetchLike } from "@formless63/provider-http";
import { resolveHost } from "@formless63/provider-http/node";
import { z } from "zod";
import { signedCents } from "./parse-statement.server";
import { lineSchema } from "./statements";

const hosts = new Set([
	"https://bridge.simplefin.org",
	"https://beta-bridge.simplefin.org",
]);
export class Reconnect extends Error {}
function endpoint(value: string, claim = false) {
	const url = new URL(value);
	if (!hosts.has(url.origin) || url.search || url.hash) throw new Reconnect();
	if (claim) {
		if (
			url.username ||
			url.password ||
			!/^\/simplefin\/claim\/[A-Za-z0-9._~-]+$/.test(url.pathname)
		)
			throw new Reconnect();
	} else if (
		!url.username ||
		!url.password ||
		!/^\/simplefin\/?$/.test(url.pathname)
	)
		throw new Reconnect();
	return url;
}
const accountSet = z.object({
	errors: z.array(z.unknown()).optional(),
	errlist: z.array(z.object({ code: z.string() })).optional(),
	accounts: z
		.array(
			z.object({
				id: z.string().min(1).max(255),
				name: z.string().trim().min(1).max(200),
				currency: z.string(),
				transactions: z
					.array(
						z.object({
							id: z.string().min(1).max(255),
							description: z.string(),
							amount: z.string(),
							posted: z.int().nonnegative(),
							transacted_at: z.int().positive().optional(),
							pending: z.boolean().optional(),
						}),
					)
					.max(2000)
					.optional(),
			}),
		)
		.max(100),
});

export function bridge(fetch?: FetchLike) {
	const client = (url: URL, secrets: string[]) =>
		createHttpClient({
			provider: "SimpleFIN",
			baseUrl: url.origin,
			timeoutMs: 12000,
			maxResponseBytes: 2 * 1024 * 1024,
			resolveHost: fetch ? undefined : resolveHost,
			fetch,
			secrets,
		});
	return {
		async claim(setup: string, signal: AbortSignal) {
			const url = endpoint(Buffer.from(setup, "base64").toString("utf8"), true);
			const response = await client(url, [setup, url.pathname]).request({
				operation: "connection.claim",
				path: url.pathname,
				method: "POST",
				signal,
			});
			if (response.status !== 200) throw new Reconnect();
			const access = endpoint(response.text.trim());
			if (access.origin !== url.origin) throw new Reconnect();
			return access.href;
		},
		async accounts(
			access: string,
			signal: AbortSignal,
			range?: { start: number; end: number },
		) {
			const url = endpoint(access);
			const credentials = Buffer.from(
				`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`,
			).toString("base64");
			const response = await client(url, [
				access,
				credentials,
				url.password,
			]).request({
				operation: "accounts.read",
				path: "/simplefin/accounts",
				headers: { authorization: `Basic ${credentials}` },
				signal,
				query: range
					? { "start-date": range.start, "end-date": range.end, pending: 1 }
					: { "balances-only": 1 },
			});
			if (response.status === 401 || response.status === 403)
				throw new Reconnect();
			if (response.status !== 200) throw new Error();
			const result = accountSet.parse(response.json());
			if (result.errlist?.some((e) => e.code.endsWith(".auth")))
				throw new Reconnect();
			if (result.errors?.length || result.errlist?.length) throw new Error();
			return result.accounts.filter((account) => account.currency === "USD");
		},
	};
}

export function observations(
	account: Awaited<ReturnType<ReturnType<typeof bridge>["accounts"]>>[number],
	timezone: string,
) {
	const date = new Intl.DateTimeFormat("sv-SE", {
		timeZone: timezone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	});
	return (account.transactions ?? []).map((item, index) => {
		const seconds = item.posted || (item.pending ? item.transacted_at : 0);
		if (!seconds) throw new Error();
		return lineSchema.parse({
			rowNumber: index + 1,
			description: item.description,
			externalId: item.id,
			pending: item.pending ?? false,
			occurredOn: date.format(seconds * 1000),
			cents: signedCents(item.amount),
		});
	});
}
