import { randomUUID } from "node:crypto";
import { and, eq, type SQL, sql } from "drizzle-orm";
import type { JobActor } from "#/features/access/access.server";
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
	lineSchema,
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
	| { format: "csv" | "ofx"; mapping?: StatementMapping; storageKey: string }
	| { format: "feed"; mapping?: never; storageKey?: never }
);

function classify(rows: RecordRow[], bankId: string, lines: StatementLine[]) {
	const created: RecordRow[] = [];
	const updated = new Map<string, RecordRow>();
	const observations = lines.map((line) => {
		const { rowNumber, ...values } = line;
		const matches = rows.filter(
			(row) => !row.candidateId || row.resolution === "distinct",
		);
		const sameId = line.externalId
			? matches.find((row) => row.externalId === line.externalId)
			: undefined;
		let transaction = sameId;
		let outcome: typeof statementRows.$inferSelect.outcome = "existing";
		if (
			sameId &&
			sameId.cents === line.cents &&
			(line.pending !== sameId.pending || sameId.occurredOn === line.occurredOn)
		) {
			if (sameId.pending && !line.pending) {
				Object.assign(sameId, values);
				updated.set(sameId.id, sameId);
				outcome = "advanced";
			}
		} else {
			const candidate =
				sameId ??
				matches.find(
					(row) =>
						row.cents === line.cents &&
						((row.occurredOn === line.occurredOn &&
							row.description.toLowerCase() ===
								line.description.toLowerCase()) ||
							(row.pending &&
								!line.pending &&
								row.description.toLowerCase() ===
									line.description.toLowerCase() &&
								Math.abs(
									Date.parse(row.occurredOn) - Date.parse(line.occurredOn),
								) <=
									7 * 86400000)),
				);
			transaction = {
				...values,
				id: randomUUID(),
				bankId,
				candidateId: candidate?.id ?? null,
				resolution: null,
			};
			created.push(transaction);
			rows.push(transaction);
			outcome = candidate ? "review" : "new";
		}
		if (!transaction) throw new AccountingError(unavailable);
		return { ...values, rowNumber, transactionId: transaction.id, outcome };
	});
	return { created, updated: [...updated.values()], observations };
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
	const records = await tx
		.select()
		.from(bankTransactions)
		.where(and(allowed, eq(bankTransactions.bankId, source.bankId)))
		.for("update");
	const batch = classify(records, source.bankId, lines);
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
