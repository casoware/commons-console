/** What a caller learns when a server function fails and nobody wrote why. */
export const generic = "The request could not be completed.";

// Errors written for the reader are plain, with one sentence. A failed check of
// the input lists the fields, and a database error carries the statement.
export function publicError(error: unknown) {
	if (!(error instanceof Error)) return error;
	const plain =
		error.name === "Error" &&
		error.cause === undefined &&
		!("code" in error) &&
		!("query" in error) &&
		!/^\s*[[{]|[\n\r]/.test(error.message);
	return plain ? error : new Error(generic);
}
