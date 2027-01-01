import type { Problem, Reason } from "./health";

// Something is wrong with this one message. Setting it aside is safe, because
// trying again gives the same result. Everything else stops the pass.
export class MessageFault extends Error {
	constructor(readonly reason: Reason) {
		super("Message cannot be imported");
	}
}
export class SyncFault extends Error {
	constructor(readonly problem: Problem) {
		super("Mailbox cannot be synchronized");
	}
}
type Detail = {
	code?: unknown;
	originalCode?: unknown;
	authenticationFailed?: boolean;
	mailboxMissing?: boolean;
	responseStatus?: string;
	serverResponseCode?: string;
	responseCode?: number;
	cause?: unknown;
};
function* chain(error: unknown) {
	let at = error;
	for (let n = 0; n < 5 && at && typeof at === "object"; n++) {
		yield at as Detail;
		at = (at as Detail).cause;
	}
}
function sqlState(error: unknown) {
	for (const { code } of chain(error))
		if (typeof code === "string" && /^(?=.*\d)[0-9A-Z]{5}$/.test(code))
			return code;
}

// PostgreSQL rejected a value (data, constraint or size), not the connection.
export const isDataFault = (error: unknown) =>
	/^(22|23|54)/.test(sqlState(error) ?? "");

// Provider answers that describe its own state rather than one message.
const busy =
	/^(UNAVAILABLE|INUSE|LIMIT|OVERQUOTA|SERVERBUG|CONTACTADMIN|EXPIRED|PRIVACYREQUIRED|AUTH.*)$/;
export function refusedOne(error: unknown) {
	for (const e of chain(error))
		if (e.responseStatus === "NO" || e.responseStatus === "BAD")
			return (
				e.code !== "ETHROTTLE" &&
				e.code !== "MessageLimitExceeded" &&
				!busy.test(e.serverResponseCode ?? "")
			);
	return false;
}
// The answer to one fetch broke the protocol limits and closed the connection.
export const unreadableAnswer = (error: unknown) =>
	[...chain(error)].some((e) =>
		/^(LiteralTooLarge|ResponseTooLarge|LineTooLarge|TooManyTokens|MAX_IMAP_NESTING_REACHED|ParserError.*)$/.test(
			String(e.code ?? ""),
		),
	);

// Reduces a provider or system error to one safe code. The error itself may
// carry addresses, server text or credentials and is never stored or logged.
export function explain(error: unknown): Problem {
	if (error instanceof SyncFault) return error.problem;
	if (sqlState(error)) return "storage";
	for (const e of chain(error)) {
		const code = String(e.originalCode ?? e.code ?? "");
		if (
			e.code === "EAUTH" ||
			e.authenticationFailed ||
			e.responseCode === 534 ||
			e.responseCode === 535 ||
			/^AUTH/.test(e.serverResponseCode ?? "")
		)
			return "signin";
		if (e.mailboxMissing) return "folder";
		if (/TIMEOUT|TIMEDOUT/i.test(code)) return "timeout";
		if (
			/^(ENOTFOUND|EAI_|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|EDNS)/.test(code)
		)
			return "unreachable";
		if (
			e.code === "ETLS" ||
			/CERT|ERR_TLS|ERR_SSL|EPROTO|STARTTLS|UPGRADE|^(UNABLE_TO|SELF_SIGNED)/.test(
				code,
			)
		)
			return "security";
		if (/^(ENOSPC|EACCES|EROFS|EDQUOT|EIO|EMFILE|ENOENT)$/.test(code))
			return "storage";
	}
	for (const e of chain(error)) {
		const code = String(e.code ?? "");
		if (e.responseStatus || e.responseCode || code === "ETHROTTLE")
			return "provider";
		if (
			/^(ECONN|EPIPE|ESOCKET|NoConnection|EConnectionClosed|ClosedAfter)/.test(
				code,
			)
		)
			return "unreachable";
	}
	return "stopped";
}
