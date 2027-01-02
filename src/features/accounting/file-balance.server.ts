import { createHash } from "node:crypto";
import { type SQL, sql } from "drizzle-orm";
import { createPrivateFiles } from "#/lib/private-files.server";
import {
	bankAccounts,
	statementImports,
	statementRows,
} from "./finance-schema";
import { parseStatement, readColumns } from "./parse-statement.server";
import type { LedgerTransaction as Tx } from "./setup.server";
import {
	type MonthEnd,
	maxBytes,
	plainText,
	rememberedMapping,
	type StatementMapping,
	usedTwice,
} from "./statements";

/** The files that bank lines came from, as they were added. */
export const statementFiles = createPrivateFiles(["statements"]);

type Stored = { storageKey: string; byteCount: number; digest: string };
/** Reads a kept file, and refuses one that is not what was added. */
export async function readStored(
	{ storageKey, byteCount, digest }: Stored,
	files: typeof statementFiles = statementFiles,
	signal?: AbortSignal,
) {
	const { body, contentLength } = await files.getObject(storageKey, { signal });
	try {
		if (contentLength !== byteCount || contentLength > maxBytes)
			throw new Error("The kept file has another size.");
		const chunks: Buffer[] = [];
		for await (const chunk of body) chunks.push(chunk);
		signal?.throwIfAborted();
		const bytes = Buffer.concat(chunks);
		if (createHash("sha256").update(bytes).digest("hex") !== digest)
			throw new Error("The kept file has changed.");
		return bytes;
	} finally {
		body.destroy();
	}
}

type Read = {
	last?: MonthEnd;
	// The balance may stand in a column that nobody has named.
	ask?: boolean;
};
/**
 * What the bank held behind the newest row of a file. A balance counts only if
 * it agrees with every amount, so a column that is taken for one by its name
 * cannot be wrong.
 */
export function balanceOf(
	bytes: Uint8Array,
	kind: string,
	mapping: StatementMapping,
): Read {
	const found = readColumns(bytes);
	const before = rememberedMapping(mapping, found) ?? mapping;
	const draft = { ...mapping, balance: before.balance };
	if (draft.balance && !usedTwice(draft)) {
		const last = parseStatement(bytes, kind, draft).balance?.last;
		return last ? { last } : {};
	}
	const used = new Set(
		Object.values(mapping).map((name) => plainText(String(name))),
	);
	return {
		ask: found.columns.some(
			(name, index) =>
				!used.has(plainText(name)) &&
				found.sample.length > 0 &&
				found.sample.every(
					(row) =>
						row.length === found.columns.length &&
						/^\(?-?\$?[\d,]+\.\d\d\)?$/.test((row[index] ?? "").trim()),
				),
		),
	};
}

// A file never changes, and neither does what it says with the same columns.
const known = new Map<string, Read>();
/**
 * The balance at the end of a file that was added before balances were kept,
 * if its last row is newer than the balance that is known. It is read from the
 * kept file, and nothing is written. The caller has checked who may look.
 */
export async function laterBalance(
	tx: Pick<Tx, "execute">,
	view: SQL<boolean>,
	bankId: string,
	day: string | undefined,
	files: typeof statementFiles,
): Promise<Read> {
	const { rows } = await tx.execute<{
		key: string;
		digest: string;
		bytes: number;
		mapping: StatementMapping;
		kind: string;
	}>(sql`
 select i.storage_key as key,i.digest,i.byte_count as bytes,i.mapping,b.kind
 from ${statementImports} i join ${bankAccounts} b on b.id=i.bank_id join ${statementRows} r on r.import_id=i.id and not r.pending
 where ${view} and i.bank_id=${bankId} and i.format='csv' and i.mapping is not null
 group by i.id,b.id having max(r.occurred_on)::text>greatest(${day ?? ""},coalesce(i.last_balance->>'day',''))
 order by max(r.occurred_on) desc,i.created_at desc limit 5`);
	let ask = false;
	for (const row of rows) {
		const key = `${row.digest}/${JSON.stringify(row.mapping)}`;
		let read = known.get(key);
		if (!read) {
			let bytes: Uint8Array;
			try {
				bytes = await readStored(
					{ storageKey: row.key, byteCount: row.bytes, digest: row.digest },
					files,
				);
			} catch {
				// Gone or damaged, and perhaps back later.
				ask = true;
				continue;
			}
			try {
				read = balanceOf(bytes, row.kind, row.mapping);
			} catch {
				read = {};
			}
			known.set(key, read);
		}
		if (read.last && read.last.day > (day ?? "")) return read;
		ask ||= !!read.ask;
	}
	return { ask };
}
