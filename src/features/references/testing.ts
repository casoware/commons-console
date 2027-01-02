import { type Reader, referencesIn } from "./references.server";

/** The reference of a record. For one that is not there it is a guess. */
export const referenceTo = async (reader: Reader, id: string) =>
	(await referencesIn(reader, id))[id] ?? "FILE-ZZZZZ";

/**
 * What no address, message or page may show. The accounts of a test have one as
 * the name of their mailbox.
 */
export const internalId =
	/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?!(?:@|%40)example)/i;
