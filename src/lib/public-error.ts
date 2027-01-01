/** What a caller learns when something failed that nobody planned for. */
export const generic = "The request could not be completed.";

/**
 * A refusal written for the person who made the request. Its message reaches
 * them word for word, so it names no account they cannot see and nothing from
 * inside. Every other error is a fault: it is logged and its text stays here.
 */
export class PublicError extends Error {
	readonly forUser = true;
}
// Reusable integrations carry the mark without importing this file.
export const isPublic = (error: unknown): error is Error =>
	error instanceof Error && "forUser" in error && error.forUser === true;

/** The refusal itself, or this text in place of a fault, which gets logged. */
export const refused = (error: unknown, text: string) =>
	isPublic(error) ? error : new PublicError(text, { cause: error });

// A redirect, a limit or a missing page is an answer of the framework.
const answers = (error: unknown) =>
	error instanceof Response ||
	(!!error && typeof error === "object" && "isNotFound" in error);

/** What may leave the server. */
export function publicError(error: unknown) {
	if (answers(error)) return error;
	if (!isPublic(error)) return new Error(generic);
	return error.cause === undefined ? error : new PublicError(error.message);
}
/** The fault to log, if this is or hides one. */
export function faultOf(error: unknown): unknown {
	if (answers(error)) return undefined;
	return isPublic(error) ? error.cause && faultOf(error.cause) : error;
}
