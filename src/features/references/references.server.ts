import { type SQLWrapper, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { type Prefix, readReference } from "./kinds";
import type { Names } from "./names";
import { recordReferences } from "./schema";

export type Reader = Pick<NodePgDatabase, "select">;

/** The reference of the record with this ID, inside a statement. */
export const referenceOf = (id: SQLWrapper) =>
	sql<string>`(select named.reference from record_reference named where named.record_id=(${id})::text)`;

/** The reference of one record that the caller has already read or written. */
export async function referenceFor(reader: Reader, id: string) {
	const { [id]: reference } = await referencesOf(reader, [id]);
	if (!reference) throw new Error("No reference");
	return reference;
}
async function referencesOf(reader: Reader, ids: string[]): Promise<Names> {
	if (!ids.length) return {};
	const rows = await reader
		.select()
		.from(recordReferences)
		.where(sql`${recordReferences.recordId}=any(${sql.param(ids)}::text[])`);
	return Object.fromEntries(rows.map((row) => [row.recordId, row.reference]));
}

// An ID is a UUID, and that of an account can be 32 letters and digits.
const id = /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9A-Za-z]{32})$/;
function collect(value: unknown, found: Set<string>) {
	if (typeof value === "string") {
		if (id.test(value)) found.add(value);
	} else if (Array.isArray(value)) {
		for (const item of value) collect(item, found);
	} else if (value && typeof value === "object" && !(value instanceof Date)) {
		for (const item of Object.values(value)) collect(item, found);
	}
}
/** The references of all records that are named somewhere in an answer. */
export async function referencesIn(reader: Reader, value: unknown) {
	const found = new Set<string>();
	collect(value, found);
	return referencesOf(reader, [...found]);
}

// No record has this ID. The query that follows then finds nothing, the same
// as for a record that the person may not open.
const nobody = "00000000-0000-0000-0000-000000000000";
/**
 * The ID behind the reference in an address. The caller has to check the rights
 * of the person, as for any ID.
 */
export async function recordOf(
	reader: Reader,
	given: unknown,
	...expected: Prefix[]
): Promise<string> {
	const named = readReference(given);
	if (!named || !expected.includes(named.prefix)) return nobody;
	const [row] = await reader
		.select({ id: recordReferences.recordId })
		.from(recordReferences)
		.where(sql`${recordReferences.reference}=${named.reference}`);
	return row?.id ?? nobody;
}
/** The same for the `ref` of a download. */
export const askedFor = (
	reader: Reader,
	request: Request,
	...expected: Prefix[]
) =>
	recordOf(reader, new URL(request.url).searchParams.get("ref"), ...expected);
