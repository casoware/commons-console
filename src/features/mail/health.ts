// Plain words for stored codes. Safe for the browser: no provider text, host
// name or message content ever becomes one of these values.
export const problems = {
	signin: "The mail provider refused the user name or password.",
	unreachable: "The mail server could not be reached. Check the host and port.",
	timeout: "The mail server did not answer in time.",
	security:
		"A secure connection could not be made. Check the security setting, the port and the server certificate.",
	folder: "A folder named in the connection settings was not found.",
	provider: "The mail provider refused the request.",
	setup:
		"The saved connection settings are missing or cannot be read. Enter them again.",
	storage: "This server could not save the mail.",
	stopped: "The sync stopped unexpectedly.",
} as const;
export type Problem = keyof typeof problems;
export const problemText = (code: string | null) =>
	problems[(code ?? "") as Problem] ?? problems.stopped;

export const reasons = {
	headers: "Its headers are larger than the app accepts.",
	parts: "It has more parts than the app accepts.",
	format: "Its format could not be read.",
	content: "It contains data the app could not store.",
	unreadable: "The mail provider would not hand it over.",
	gone: "It is no longer in the folder at the mail provider.",
} as const;
export type Reason = keyof typeof reasons;
export const reasonText = (code: string) =>
	reasons[code as Reason] ?? reasons.format;
