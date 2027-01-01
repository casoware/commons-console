import { createHash } from "node:crypto";
import {
	createHttpClient,
	createRateBudget,
	type FetchLike,
	type HttpClient,
	type HttpResult,
	kindFromStatus,
	sleep,
} from "@formless63/provider-http";
import { resolveHost } from "@formless63/provider-http/node";
import {
	classifyError,
	classifyStatus,
	repeatAdvice,
} from "@formless63/provider-http/policy";
import { z } from "zod";
import { parseAmount } from "./journal";
import type { ExceptionReason } from "./simplefin";
import { lineSchema, type StatementLine } from "./statements";

const hosts = new Set([
	"https://bridge.simplefin.org",
	"https://beta-bridge.simplefin.org",
]);
/** SimpleFIN does not accept the stored access, or it cannot be read. */
export class Reconnect extends Error {}
/** SimpleFIN wants its subscription renewed before it answers again. */
export class PaymentNeeded extends Error {}
/**
 * The setup token works once. Says what is known about it after a failure:
 * never sent, refused by SimpleFIN, sent without an answer, or used up.
 */
export class ClaimFailed extends Error {
	constructor(readonly token: "unused" | "refused" | "unknown" | "spent") {
		super(`Setup token ${token}`);
	}
}

function claimEndpoint(setup: string) {
	const url = URL.parse(Buffer.from(setup, "base64").toString("utf8"));
	if (
		!url ||
		!hosts.has(url.origin) ||
		url.search ||
		url.hash ||
		url.username ||
		url.password ||
		!/^\/simplefin\/claim\/[A-Za-z0-9._~-]+$/.test(url.pathname)
	)
		throw new ClaimFailed("unused");
	return url;
}
function accessEndpoint(value: string) {
	const url = URL.parse(value);
	if (
		!url ||
		!hosts.has(url.origin) ||
		url.search ||
		url.hash ||
		!url.username ||
		!url.password ||
		!/^\/simplefin\/?$/.test(url.pathname)
	)
		throw new Reconnect();
	return url;
}

// Only the envelope has to be right. An account or a line that is not is
// reported on its own, so that it never costs the others.
const text = z.string().nullish().catch(null);
const loose = z.array(z.unknown()).nullish().catch(null);
const envelope = z.object({
	accounts: z.array(z.unknown()).max(200),
	connections: loose,
	errlist: loose,
	errors: loose,
});
const problem = z.object({
	code: text,
	msg: text,
	conn_id: text,
	account_id: text,
});
const connection = z.object({ conn_id: z.string(), name: text });
const accountId = z.string().min(1).max(255);
const accountShape = z.object({
	id: accountId,
	name: z.string().trim().min(1).max(200),
	currency: z.string(),
	conn_id: text,
	org: z.object({ name: text, domain: text }).nullish().catch(null),
	balance: z.unknown(),
	"balance-date": z.unknown(),
	transactions: z.array(z.unknown()).nullish(),
});
const transaction = z.object({
	id: z.string().min(1).max(255),
	posted: z.int().nonnegative(),
	amount: z.string(),
	description: text,
	transacted_at: z.int().positive().nullish().catch(null),
	pending: z.boolean().nullish().catch(null),
});

export type ProviderNotice = {
	text: string;
	atBank: boolean;
	/** The accounts whose lines may be incomplete, or "unknown". */
	about: string[] | "unknown";
};
export type ProviderAccount = {
	id: string;
	name: string;
	connection?: string;
	institution?: string;
	balance?: { cents: number; at: Date };
	transactions: unknown[];
};

/** Signed integer cents, zero included, or null if it is not exact USD. */
export function exactCents(value: unknown) {
	if (typeof value !== "string") return null;
	const plain = value.trim().replace(/(\.\d\d)0+$/, "$1");
	const unsigned = plain.replace(/^[-+]/, "");
	if (/^0+(\.0{1,2})?$/.test(unsigned)) return 0;
	const cents = parseAmount(unsigned);
	return cents && (plain.startsWith("-") ? -cents : cents);
}

// SimpleFIN expects about one reading a day and refuses a client that asks far
// more often. Shared by every reading of this process.
const dailyReads = createRateBudget({
	provider: "SimpleFIN",
	capacity: 24,
	refillPerSecond: 24 / 86400,
	maxWaitMs: 0,
});

// A reading changes nothing at SimpleFIN, so a dropped one is sent once more.
async function readTwice(
	send: () => Promise<HttpResult>,
	pause: number,
	signal: AbortSignal,
) {
	for (let last = false; ; last = true) {
		try {
			const result = await send();
			const outcome = classifyStatus(result.status);
			if (last || outcome !== "server_error") return result;
		} catch (error) {
			const outcome = classifyError(error);
			if (last || !outcome || !repeatAdvice("GET", outcome).repeat) throw error;
		}
		await sleep(pause, signal);
	}
}

function readNotices(
	http: HttpClient,
	answer: z.infer<typeof envelope>,
	accounts: ProviderAccount[],
): ProviderNotice[] {
	// Angle brackets would read as markup in a notification.
	const clean = (value: string) =>
		[...http.safeText(value.replace(/[<>]/g, " "), 240)]
			.filter((letter) => !/\p{Cs}/u.test(letter))
			.join("");
	const coded = (answer.errlist ?? []).flatMap((item) => {
		const { data } = problem.safeParse(item);
		if (!data) return [];
		const code = data.code ?? "";
		if (code.startsWith("gen.auth")) throw new Reconnect();
		const one = accounts.filter(
			(account) =>
				(data.account_id === account.id &&
					(!data.conn_id || data.conn_id === account.connection)) ||
				(!data.account_id &&
					!!data.conn_id &&
					data.conn_id === account.connection),
		);
		return [
			{
				text:
					clean(data.msg ?? "") ||
					"SimpleFIN reported a problem without describing it.",
				atBank: code.startsWith("con."),
				about:
					data.account_id || data.conn_id
						? one.map((account) => account.id)
						: ("unknown" as const),
			},
		];
	});
	if (coded.length) return coded.slice(0, 20);
	// The older form of the protocol sends only text.
	return (answer.errors ?? [])
		.flatMap((item) => {
			const message = typeof item === "string" ? clean(item) : "";
			if (!message) return [];
			const named = accounts.filter(
				(account) =>
					account.institution &&
					message.toLowerCase().includes(account.institution.toLowerCase()),
			);
			return [
				{
					text: message,
					atBank: /connection|auth|attention|log ?in|credential/i.test(message),
					about: named.length
						? named.map((account) => account.id)
						: ("unknown" as const),
				},
			];
		})
		.slice(0, 20);
}

export function bridge(fetch?: FetchLike, { pause = 1000 } = {}) {
	const client = (url: URL, secrets: string[], reading = false) =>
		createHttpClient({
			provider: "SimpleFIN",
			baseUrl: url.origin,
			timeoutMs: 12000,
			maxResponseBytes: 2 * 1024 * 1024,
			resolveHost: fetch ? undefined : resolveHost,
			rateBudget: reading && !fetch ? dailyReads : undefined,
			fetch,
			secrets,
		});
	return {
		/** Trade the setup token for the access. Never repeated by itself. */
		async claim(setup: string, signal: AbortSignal) {
			const url = claimEndpoint(setup);
			let response: HttpResult;
			try {
				response = await client(url, [setup, url.pathname]).request({
					operation: "connection.claim",
					path: url.pathname,
					method: "POST",
					signal,
				});
			} catch {
				throw new ClaimFailed("unknown");
			}
			if (response.status !== 200)
				throw new ClaimFailed(
					["server_error", "throttled"].includes(
						classifyStatus(response.status),
					)
						? "unknown"
						: "refused",
				);
			try {
				const access = accessEndpoint(response.text.trim());
				if (access.origin === url.origin) return access.href;
			} catch {}
			throw new ClaimFailed("spent");
		},
		async accounts(
			access: string,
			signal: AbortSignal,
			range?: { start: number; end: number },
		) {
			const url = accessEndpoint(access);
			const user = decodeURIComponent(url.username);
			const password = decodeURIComponent(url.password);
			const credentials = Buffer.from(`${user}:${password}`).toString("base64");
			const http = client(
				url,
				[access, credentials, url.password, password, url.username],
				true,
			);
			const response = await readTwice(
				() =>
					http.request({
						operation: "accounts.read",
						path: "/simplefin/accounts",
						headers: { authorization: `Basic ${credentials}` },
						signal,
						query: range
							? { "start-date": range.start, "end-date": range.end, pending: 1 }
							: { "balances-only": 1 },
					}),
				pause,
				signal,
			);
			if (response.status === 401 || response.status === 403)
				throw new Reconnect();
			if (response.status === 402) throw new PaymentNeeded();
			if (response.status !== 200)
				throw http.error({
					kind: kindFromStatus(response.status),
					message: "SimpleFIN did not answer with account data",
					status: response.status,
				});
			const answer = envelope.parse(response.json());
			const names = new Map(
				(answer.connections ?? []).flatMap((item) => {
					const { data } = connection.safeParse(item);
					return data ? [[data.conn_id, data.name] as const] : [];
				}),
			);
			const accounts: ProviderAccount[] = [];
			const unreadable: string[] = [];
			for (const item of answer.accounts) {
				const { data } = accountShape.safeParse(item);
				if (!data) {
					const id = z.object({ id: accountId }).safeParse(item);
					if (id.data) unreadable.push(id.data.id);
					continue;
				}
				if (data.currency !== "USD") continue;
				const cents = exactCents(data.balance);
				const seconds = Number(data["balance-date"]);
				accounts.push({
					id: data.id,
					name: data.name,
					connection: data.conn_id ?? undefined,
					institution:
						(
							names.get(data.conn_id ?? "") ||
							data.org?.name ||
							data.org?.domain
						)?.slice(0, 120) || undefined,
					...(cents !== null && seconds > 0 && seconds < 1e11
						? { balance: { cents, at: new Date(seconds * 1000) } }
						: {}),
					transactions: data.transactions ?? [],
				});
			}
			return {
				accounts,
				unreadable,
				notices: readNotices(http, answer, accounts),
			};
		},
	};
}
export type Provider = ReturnType<typeof bridge>;

export const dayIn = (timezone: string) => {
	const format = new Intl.DateTimeFormat("sv-SE", {
		timeZone: timezone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	});
	return (at: Date) => format.format(at);
};

export type SetAside = {
	lineKey: string;
	reason: ExceptionReason;
	occurredOn: string | null;
	amount: string;
	description: string;
};

/**
 * The lines of one account that lie in the requested time, and those that
 * cannot be bank lines, each with its reason. A bad line never costs a good one.
 */
export function observations(
	account: Pick<ProviderAccount, "transactions">,
	timezone: string,
	range?: { start: number; end: number },
) {
	const day = dayIn(timezone);
	const lines = new Map<string, StatementLine>();
	const aside = new Map<string, SetAside>();
	let outside = 0;
	for (const [index, item] of account.transactions.entries()) {
		const raw = (item ?? {}) as Record<string, unknown>;
		const shown = (value: unknown, limit: number) =>
			typeof value === "string" || typeof value === "number"
				? String(value)
						// biome-ignore lint/suspicious/noControlCharactersInRegex: PostgreSQL text holds no null, and no other control belongs in a bank line.
						.replace(/[\u0000-\u001f\u007f]+/g, " ")
						.trim()
						.slice(0, limit)
				: "";
		const { data } = transaction.safeParse(item);
		const pending = data?.pending ?? false;
		const seconds = data?.posted || (pending ? (data?.transacted_at ?? 0) : 0);
		if (seconds && range && (seconds < range.start || seconds >= range.end)) {
			outside += 1;
			continue;
		}
		const occurredOn =
			seconds && seconds < 1e11 ? day(new Date(seconds * 1000)) : null;
		const refuse = (reason: ExceptionReason) => {
			const line = {
				reason,
				occurredOn,
				amount: shown(raw.amount, 40),
				description: shown(raw.description, 500),
			};
			const lineKey =
				data?.id ||
				createHash("sha256")
					.update(JSON.stringify([occurredOn, raw.id, line]))
					.digest("hex");
			aside.set(lineKey, { ...line, lineKey });
		};
		if (!data) {
			refuse("unreadable");
			continue;
		}
		const cents = exactCents(data.amount);
		if (cents === null) refuse("amount");
		else if (cents === 0) refuse("zero");
		else if (!occurredOn) refuse("date");
		else {
			const line = lineSchema.safeParse({
				rowNumber: index + 1,
				description: shown(data.description, 500) || "No description",
				externalId: data.id,
				pending,
				occurredOn,
				cents,
			}).data;
			const other = lines.get(data.id);
			if (!line) refuse("unreadable");
			else if (!other || (other.pending && !pending)) lines.set(data.id, line);
			else if (
				other.pending === pending &&
				(other.cents !== cents || other.occurredOn !== occurredOn)
			)
				refuse("repeated");
		}
	}
	for (const key of lines.keys())
		if (aside.get(key)?.reason !== "repeated") aside.delete(key);
	return { lines: [...lines.values()], aside: [...aside.values()], outside };
}
