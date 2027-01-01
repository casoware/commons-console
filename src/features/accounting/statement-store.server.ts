import { randomUUID } from "node:crypto";
import { and, asc, eq, type SQL, sql } from "drizzle-orm";
import type { JobActor } from "#/features/access/access.server";
import { dayDistance } from "#/features/payments/model";
import { logChange, unavailable } from "./finance.server";
import {
	bankAccounts,
	bankTransactions,
	statementImports,
	statementRows,
} from "./finance-schema";
import { controlTotal } from "./parse-statement.server";
import { AccountingError, type LedgerTransaction as Tx } from "./setup.server";
import {
	compatibleText,
	isUndecided,
	keptLine,
	lineSchema,
	nearDays,
	plainText,
	type StatementLine,
	type StatementMapping,
} from "./statements";

type RecordRow = typeof bankTransactions.$inferSelect;
type Source = {
	bankId: string;
	digest: string;
	lines: StatementLine[];
	byteCount: number;
} & (
	| {
			format: "csv" | "ofx";
			mapping?: StatementMapping;
			storageKey: string;
	  }
	| { format: "feed"; mapping?: never; storageKey?: never }
);
type Seen = Pick<
	typeof statementRows.$inferSelect,
	| "transactionId"
	| "occurredOn"
	| "cents"
	| "description"
	| "externalId"
	| "pending"
> & { format: Source["format"] };

// Transaction IDs are only comparable within one kind of source.
type Origin = Source["format"] | "manual";
const originOf = (format: Origin) => (format === "feed" ? "feed" : "file");
const signature = (
	line: Pick<
		RecordRow,
		"occurredOn" | "cents" | "description" | "externalId" | "pending"
	>,
) =>
	JSON.stringify([
		line.occurredOn,
		line.cents,
		plainText(line.description),
		line.externalId,
		line.pending,
	]);
const gap = (a: string, b: string) => Math.abs(dayDistance(a, b));

// Decide what each incoming line is: one already held, a pending one that has
// now posted, a possible copy from another source, or a new bank line. Lines
// listed together in one import are always separate transactions.
export function classify(
	rows: RecordRow[],
	history: Seen[],
	bankId: string,
	format: Origin,
	lines: StatementLine[],
) {
	const byId = new Map(rows.map((row) => [row.id, row]));
	const held = new Map(
		rows.map((row) => [
			row.id,
			{
				row,
				seen: new Set([signature(row)]),
				ids: new Set<string>(),
				// A person words a line differently from the bank.
				manual: true,
			},
		]),
	);
	for (const item of history) {
		const known = held.get(item.transactionId);
		if (!known) continue;
		known.manual = false;
		known.seen.add(signature(item));
		if (item.externalId)
			known.ids.add(`${originOf(item.format)}/${item.externalId}`);
	}
	const groups = new Map<string, RecordRow[]>();
	for (const row of rows) {
		const kept = keptLine(byId, row).id;
		groups.set(kept, [...(groups.get(kept) ?? []), row]);
	}
	const taken = new Set<string>();
	const take = (row: RecordRow) => taken.add(keptLine(byId, row).id);
	const absorbed = new Set<string>();
	const created: RecordRow[] = [];
	const updated = new Map<string, RecordRow>();
	const observations = new Map<
		StatementLine,
		StatementLine & {
			transactionId: string;
			outcome: typeof statementRows.$inferSelect.outcome;
		}
	>();
	const observe = (
		line: StatementLine,
		transactionId: string,
		outcome: typeof statementRows.$inferSelect.outcome,
	) => observations.set(line, { ...line, transactionId, outcome });
	const remaining: { line: StatementLine; sameId?: RecordRow }[] = [];
	// An identical row from an overlapping range is the row already held.
	for (const line of lines) {
		const key = signature(line);
		const match = [...held.values()].find(
			({ row, seen }) => !absorbed.has(row.id) && seen.has(key),
		);
		if (!match) continue;
		absorbed.add(match.row.id);
		take(match.row);
		observe(line, match.row.id, "existing");
	}
	for (const line of lines) {
		if (observations.has(line)) continue;
		const same = line.externalId
			? [...held.values()]
					.filter(
						({ row, ids }) =>
							row.externalId === line.externalId ||
							ids.has(`${originOf(format)}/${line.externalId}`),
					)
					.map(({ row }) => keptLine(byId, row))
			: [];
		const target = same.find(
			(row) =>
				row.cents === line.cents &&
				(line.pending !== row.pending ||
					gap(row.occurredOn, line.occurredOn) <= nearDays),
		);
		if (!target) {
			remaining.push({ line, sameId: same[0] });
			continue;
		}
		take(target);
		const settles = target.pending && !line.pending;
		if (settles) {
			const { rowNumber: _row, ...values } = line;
			Object.assign(target, values);
			updated.set(target.id, target);
		}
		observe(line, target.id, settles ? "advanced" : "existing");
	}
	// Propose the closest copy for each line, one proposal per held line.
	const proposals = remaining
		.flatMap(({ line, sameId }) =>
			[...groups].flatMap(([id, members]) => {
				const kept = byId.get(id);
				if (!kept || taken.has(id) || isUndecided(kept)) return [];
				if (sameId?.id === id) return [{ line, kept, score: -1 }];
				if (kept.cents !== line.cents) return [];
				const days = gap(kept.occurredOn, line.occurredOn);
				const identical = members.some(
					(row) => plainText(row.description) === plainText(line.description),
				);
				const otherId =
					line.externalId &&
					members.some((row) =>
						[...(held.get(row.id)?.ids ?? [])].some((key) =>
							key.startsWith(`${originOf(format)}/`),
						),
					);
				const eligible = otherId
					? identical && !days
					: (identical && kept.pending && !line.pending && days <= 7) ||
						(days <= nearDays &&
							members.some(
								(row) =>
									format === "manual" ||
									held.get(row.id)?.manual ||
									compatibleText(row.description, line.description),
							));
				return eligible
					? [{ line, kept, score: days * 10 + Number(!identical) }]
					: [];
			}),
		)
		.sort((a, b) => a.score - b.score);
	const candidates = new Map<StatementLine, string>();
	for (const { line, kept } of proposals) {
		if (candidates.has(line) || taken.has(kept.id)) continue;
		candidates.set(line, kept.id);
		taken.add(kept.id);
	}
	for (const { line } of remaining) {
		const { rowNumber: _row, ...values } = line;
		const candidateId = candidates.get(line) ?? null;
		const row: RecordRow = {
			...values,
			id: randomUUID(),
			bankId,
			candidateId,
			resolution: null,
			reason: null,
			decidedBy: null,
			decidedAt: null,
		};
		created.push(row);
		observe(line, row.id, candidateId ? "review" : "new");
	}
	return {
		created,
		updated: [...updated.values()],
		observations: [...observations.values()],
	};
}

// Every row a bank account already holds, with each source that listed it.
export async function heldLines(tx: Tx, allowed: SQL<boolean>, bankId: string) {
	const rows = await tx
		.select()
		.from(bankTransactions)
		.where(and(allowed, eq(bankTransactions.bankId, bankId)))
		.orderBy(asc(bankTransactions.occurredOn), asc(bankTransactions.id))
		.for("update");
	const history = await tx
		.select({
			transactionId: statementRows.transactionId,
			occurredOn: statementRows.occurredOn,
			cents: statementRows.cents,
			description: statementRows.description,
			externalId: statementRows.externalId,
			pending: statementRows.pending,
			format: statementImports.format,
		})
		.from(statementRows)
		.innerJoin(
			statementImports,
			eq(statementImports.id, statementRows.importId),
		)
		.where(and(allowed, eq(statementImports.bankId, bankId)));
	return { rows, history };
}

// Serialize all observations of one account. A statement only records evidence
// and review items. It never creates, clears or matches a journal line.
export async function importStatement(
	tx: Tx,
	actor: JobActor,
	allowed: SQL<boolean>,
	source: Source,
) {
	const lines = source.lines.map((line) => lineSchema.parse(line));
	const total = controlTotal(lines);
	const [bank] = await tx
		.select()
		.from(bankAccounts)
		.where(and(allowed, eq(bankAccounts.id, source.bankId)))
		.for("update");
	if (!bank) throw new AccountingError(unavailable);
	const [existing] = await tx
		.select()
		.from(statementImports)
		.where(
			and(
				allowed,
				eq(statementImports.bankId, bank.id),
				eq(statementImports.digest, source.digest),
			),
		);
	if (existing) {
		if (
			existing.format !== source.format ||
			JSON.stringify(
				existing.mapping,
				Object.keys(existing.mapping ?? {}).sort(),
			) !==
				JSON.stringify(
					source.mapping ?? null,
					Object.keys(source.mapping ?? {}).sort(),
				)
		)
			throw new AccountingError("Already imported with different columns.");
		return { id: existing.id, replayed: true };
	}
	const {
		rows: [receipt],
	} = await tx.execute<{ id: string }>(sql`
 insert into ${statementImports} (bank_id,format,mapping,digest,storage_key,byte_count,row_count,total_cents,actor_id,office_id)
 select ${source.bankId},${source.format},${source.mapping ? JSON.stringify(source.mapping) : null}::jsonb,${source.digest},${source.storageKey ?? null},
 ${source.byteCount},${lines.length},${total},${actor.userId},${actor.officeId ?? null} where ${allowed} returning id`);
	if (!receipt) throw new AccountingError(unavailable);
	const { rows, history } = await heldLines(tx, allowed, source.bankId);
	const batch = classify(rows, history, source.bankId, source.format, lines);
	const required = async (query: SQL, count: number) => {
		if (count && (await tx.execute(query)).rowCount !== count)
			throw new AccountingError(unavailable);
	};
	await required(
		sql`
 insert into ${bankTransactions} (id,bank_id,occurred_on,cents,description,external_id,pending,candidate_id)
 select r.id,${source.bankId},r."occurredOn",r.cents,r.description,r."externalId",r.pending,r."candidateId"
 from jsonb_to_recordset(${JSON.stringify(batch.created)}::jsonb) as r(id uuid,"occurredOn" date,cents bigint,description text,"externalId" text,pending boolean,"candidateId" uuid)
 where ${allowed}`,
		batch.created.length,
	);
	await required(
		sql`
 update ${bankTransactions} t set occurred_on=r."occurredOn",description=r.description,pending=false
 from jsonb_to_recordset(${JSON.stringify(batch.updated)}::jsonb) as r(id uuid,"occurredOn" date,description text)
 where t.id=r.id and t.bank_id=${source.bankId} and ${allowed}`,
		batch.updated.length,
	);
	await required(
		sql`
 insert into ${statementRows} (import_id,transaction_id,row_number,outcome,occurred_on,cents,description,external_id,pending)
 select ${receipt.id},r."transactionId",r."rowNumber",r.outcome,r."occurredOn",r.cents,r.description,r."externalId",r.pending
 from jsonb_to_recordset(${JSON.stringify(batch.observations)}::jsonb) as r("transactionId" uuid,"rowNumber" integer,outcome text,"occurredOn" date,cents bigint,description text,"externalId" text,pending boolean)
 where ${allowed}`,
		batch.observations.length,
	);
	await logChange(tx, actor, "statement", receipt.id, "import", {
		bankId: source.bankId,
		count: lines.length,
	});
	return { id: receipt.id, replayed: false };
}
