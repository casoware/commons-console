/**
 * A name for each record in a choice. Only records that share a name with
 * another one get the start of their ID, which is all that tells them apart.
 */
export function apart<T extends { id: string }>(
	rows: readonly T[],
	name: (row: T) => string,
) {
	const seen = new Map<string, number>();
	for (const row of rows) seen.set(name(row), (seen.get(name(row)) ?? 0) + 1);
	return rows.map((row) => ({
		...row,
		label:
			(seen.get(name(row)) ?? 0) > 1
				? `${name(row)} · ${row.id.slice(0, 8)}`
				: name(row),
	}));
}
