import { createHash, randomUUID } from "node:crypto";
import {
	and,
	asc,
	desc,
	eq,
	inArray,
	notInArray,
	type SQL,
	sql,
} from "drizzle-orm";
import type { JobActor } from "#/features/access/access-sql.server";
import { dayDistance } from "#/features/payments/model";
import { logChange, logChanges, unavailable } from "./finance.server";
import {
	bankAccounts,
	bankTransactions,
	feedExceptions,
	statementImports,
	statementRows,
} from "./finance-schema";
import { controlTotal } from "./parse-statement.server";
import { AccountingError, type LedgerTransaction as Tx } from "./setup.server";
import {
	checkOf,
	compatibleText,
	differentChecks,
	type Fillable,
	fillable,
	fullText,
	isOpen,
	isUndecided,
	keptLine,
	lineSchema,
	type MonthEnd,
	nearDays,
	otherColumns,
	pairDays,
	plainText,
	type SetAside,
	type StatementCheck,
	type StatementLine,
	type StatementMapping,
	type StatementPreview,
} from "./statements";

type RecordRow = typeof bankTransactions.$inferSelect;
type Source = {
	bankId: string;
	digest: string;
	balance?: StatementPreview["balance"];
	// Also fill in what lines that are here already lack.
	fill?: boolean;
	lines: StatementLine[];
	byteCount: number;
} & (
	| {
			format: "csv" | "ofx";
			mapping?: StatementMapping;
			storageKey: string;
	  }
	| {
			format: "feed";
			mapping?: never;
			storageKey?: never;
			// The days the feed was asked for. It lists every pending line of them.
			window?: Window;
	  }
);
type Window = { from: string; to: string };
type Seen = Pick<
	typeof statementRows.$inferSelect,
	| "transactionId"
	| "occurredOn"
	| "cents"
	| "description"
	| "externalId"
	| "pending"
> & {
	format: Source["format"];
	// The row of the file, when the line comes from one.
	importId?: string;
	rowNumber?: number;
};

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
// A file can be read with more columns than one before it. Then the ID is new,
// and an earlier version wrote the number of a line behind its description.
const wordings = ({ description, checkNumber, reference }: StatementLine) => {
	const numbers = [checkNumber, reference].filter((one) => !!one);
	return [
		description,
		...numbers.map((number) => `${description} · ${number}`),
	].map(bare);
};
const bare = (text: string) =>
	plainText(text).replace(/(?<= )0+(?=[1-9]\d*$)/, "");
const gap = (a: string, b: string) => Math.abs(dayDistance(a, b));
const dropped = "The bank no longer lists this pending line.";
// Set aside by an import, not by a person. It counts again if it comes back.
const wasDropped = (row: RecordRow) =>
	row.pending && row.resolution === "excluded" && !row.decidedBy;

// Decide what each incoming line is: one already held, a pending one that has
// now posted, a possible copy from another source, or a new bank line. Lines
// listed together in one import are always separate transactions.
//
// A file and the feed number their lines differently, so across the two a line
// is known by its account, posted day, amount and wording. Each listed line
// takes one held line, so two equal charges stay two.
//
// Only a pending row is ever changed here. A posted one stays as it was.
export function classify(
	rows: RecordRow[],
	history: Seen[],
	bankId: string,
	format: Origin,
	lines: StatementLine[],
	window?: Window,
) {
	const byId = new Map(rows.map((row) => [row.id, row]));
	const held = new Map(
		rows.map((row) => [
			row.id,
			{
				row,
				seen: new Set([signature(row)]),
				ids: new Set<string>(),
				origins: new Set<string>(),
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
		known.origins.add(originOf(item.format));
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
	// What the bank says now about a line it had not posted yet.
	const settle = (row: RecordRow, line: StatementLine) => {
		const { rowNumber: _row, ...values } = line;
		const back = wasDropped(row);
		if (!back && signature(row) === signature(line)) return;
		Object.assign(
			row,
			values,
			{
				checkNumber: checkOf(line) ?? row.checkNumber,
				reference: line.reference ?? row.reference,
			},
			back ? { resolution: null, reason: null, decidedAt: null } : {},
		);
		updated.set(row.id, row);
	};
	let remaining: { line: StatementLine; sameId?: RecordRow }[] = [];
	// An identical row from an overlapping range is the row already held.
	for (const line of lines) {
		const key = signature(line);
		const match = [...held.values()].find(
			({ row, seen }) => !absorbed.has(row.id) && seen.has(key),
		);
		if (!match) continue;
		absorbed.add(match.row.id);
		take(match.row);
		if (wasDropped(match.row)) settle(match.row, line);
		observe(line, match.row.id, "existing");
	}
	// The same row of a file that one of the two was read from without its IDs.
	for (const line of lines) {
		if (observations.has(line) || line.pending || originOf(format) === "feed")
			continue;
		const said = wordings(line);
		const match = [...held.values()].find(
			({ row, ids, origins }) =>
				!absorbed.has(row.id) &&
				!row.pending &&
				origins.has("file") &&
				!ids.size &&
				row.cents === line.cents &&
				row.occurredOn === line.occurredOn &&
				(!line.externalId || !row.externalId) &&
				said.includes(bare(row.description)),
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
		// A pending amount can change, for example when a hold becomes a purchase.
		const target = same.find(
			(row) =>
				row.pending ||
				(row.cents === line.cents &&
					(line.pending || gap(row.occurredOn, line.occurredOn) <= nearDays)),
		);
		if (!target) {
			remaining.push({ line, sameId: same[0] });
			continue;
		}
		take(target);
		const settles = target.pending && !line.pending;
		if (target.pending) settle(target, line);
		observe(line, target.id, settles ? "advanced" : "existing");
	}
	// The same posted line from the other kind of source. Identical wording
	// decides first. Different wording is enough only if each side has a single
	// line of that amount on that day and nothing in the text speaks against it.
	const across = (line: StatementLine) =>
		[...groups].flatMap(([id, members]) => {
			const kept = byId.get(id);
			return kept &&
				!taken.has(id) &&
				(isOpen(kept) || isUndecided(kept)) &&
				!kept.pending &&
				kept.cents === line.cents &&
				kept.occurredOn === line.occurredOn &&
				members.every((row) => {
					const origins = held.get(row.id)?.origins;
					return origins?.size && !origins.has(originOf(format));
				})
				? [{ kept, members }]
				: [];
		});
	const merge = (
		pick: (
			line: StatementLine,
			held: ReturnType<typeof across>,
		) => RecordRow | undefined,
	) => {
		remaining = remaining.filter(({ line, sameId }) => {
			const kept =
				format === "manual" || line.pending || sameId
					? undefined
					: pick(line, across(line));
			if (!kept) return true;
			take(kept);
			observe(line, kept.id, "existing");
			return false;
		});
	};
	merge(
		(line, held) =>
			held.find(({ members }) =>
				members.some(
					(row) => plainText(row.description) === plainText(line.description),
				),
			)?.kept,
	);
	const rivals = (line: StatementLine) =>
		lines.filter(
			(other) =>
				!other.pending &&
				other.cents === line.cents &&
				other.occurredOn === line.occurredOn,
		).length;
	merge((line, held) =>
		held.length === 1 &&
		rivals(line) === 1 &&
		held[0].members.some((row) => compatibleText(fullText(row), fullText(line)))
			? held[0].kept
			: undefined,
	);
	// A pending line the feed stopped listing has posted, often under a new ID,
	// or was cancelled. Nothing can have been matched to it, so the posted line
	// takes its place. The rest are set aside.
	const gone = window
		? rows.filter(
				(row) =>
					row.pending &&
					!row.resolution &&
					!taken.has(row.id) &&
					row.occurredOn >= window.from &&
					row.occurredOn <= window.to &&
					held.get(row.id)?.origins.has("feed") &&
					held.get(row.id)?.origins.size === 1,
			)
		: [];
	const successors = remaining
		.flatMap(({ line }) =>
			gone.flatMap((row) => {
				const days = dayDistance(row.occurredOn, line.occurredOn);
				return !line.pending &&
					row.cents === line.cents &&
					days >= -nearDays &&
					days <= pairDays &&
					!differentChecks(fullText(row), fullText(line))
					? [
							{
								line,
								row,
								score:
									Math.abs(days) +
									(compatibleText(fullText(row), fullText(line)) ? 0 : 20),
							},
						]
					: [];
			}),
		)
		.sort((a, b) => a.score - b.score);
	for (const { line, row } of successors) {
		if (observations.has(line) || taken.has(row.id)) continue;
		settle(row, line);
		take(row);
		observe(line, row.id, "advanced");
	}
	remaining = remaining.filter(({ line }) => !observations.has(line));
	for (const row of gone) {
		if (taken.has(row.id)) continue;
		Object.assign(row, {
			resolution: "excluded",
			reason: dropped,
			decidedAt: new Date(),
		});
		updated.set(row.id, row);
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
				const origins = held.get(kept.id)?.origins;
				const crossed = origins?.size && !origins.has(originOf(format));
				const eligible = otherId
					? identical && !days
					: (identical && kept.pending && !line.pending && days <= 7) ||
						(days <= nearDays &&
							members.some(
								(row) =>
									(crossed &&
										!days &&
										!differentChecks(fullText(row), fullText(line))) ||
									format === "manual" ||
									held.get(row.id)?.manual ||
									compatibleText(fullText(row), fullText(line)),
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
			// A number that only the wording says is a number too.
			checkNumber: checkOf(line) ?? null,
			reference: line.reference ?? null,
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

// The rows of a file that was added before are the lines they became then.
const readAgain = (
	rows: RecordRow[],
	history: Seen[],
	importId: string,
	lines: StatementLine[],
): ReturnType<typeof classify>["observations"] =>
	lines.flatMap((line) => {
		const before = history.find(
			(row) => row.importId === importId && row.rowNumber === line.rowNumber,
		);
		return before &&
			before.cents === line.cents &&
			before.occurredOn === line.occurredOn &&
			rows.some((row) => row.id === before.transactionId)
			? [
					{
						...line,
						transactionId: before.transactionId,
						outcome: "existing" as const,
					},
				]
			: [];
	});
const empty = Object.keys(fillable) as Fillable[];
type Fill = { id: string } & Record<Fillable, string | null>;
/**
 * What posted lines that are here lack and the rows of a file say. An ID that
 * another line has already stays with that line.
 */
export function missingFrom(
	rows: RecordRow[],
	observations: ReturnType<typeof classify>["observations"],
) {
	const byId = new Map(rows.map((row) => [row.id, row]));
	const ids = new Set(rows.map((row) => row.externalId));
	const fills = new Map<string, Fill>();
	for (const seen of observations) {
		const row = byId.get(seen.transactionId);
		if (seen.outcome !== "existing" || !row) continue;
		const kept = keptLine(byId, row);
		if (kept.pending || fills.has(kept.id)) continue;
		const fill: Fill = {
			id: kept.id,
			checkNumber: kept.checkNumber ? null : (seen.checkNumber ?? null),
			reference: kept.reference ? null : (seen.reference ?? null),
			externalId:
				kept.externalId || ids.has(seen.externalId) ? null : seen.externalId,
		};
		if (fill.externalId) ids.add(fill.externalId);
		if (empty.some((key) => fill[key])) fills.set(kept.id, fill);
	}
	return [...fills.values()];
}
async function fillIn(
	tx: Tx,
	actor: JobActor,
	allowed: SQL<boolean>,
	importId: string,
	bankId: string,
	fills: Fill[],
) {
	if (!fills.length) return;
	const { rowCount } = await tx.execute(sql`
 update ${bankTransactions} t set check_number=coalesce(t.check_number,r."checkNumber"),
 reference=coalesce(t.reference,r.reference),external_id=coalesce(t.external_id,r."externalId")
 from jsonb_to_recordset(${JSON.stringify(fills)}::jsonb) as r(id uuid,"checkNumber" text,reference text,"externalId" text)
 where t.id=r.id and not t.pending and t.bank_id=${bankId} and ${allowed}`);
	if (rowCount !== fills.length) throw new AccountingError(unavailable);
	await logChanges(
		tx,
		actor,
		"transaction",
		"fill",
		fills.map((fill) => ({
			id: fill.id,
			metadata: { importId, filled: empty.filter((key) => fill[key]) },
		})),
	);
}

// Every row a bank account already holds, with each source that listed it.
export async function heldLines(
	tx: Pick<Tx, "select">,
	allowed: SQL<boolean>,
	bankId: string,
	look = false,
) {
	const query = tx
		.select()
		.from(bankTransactions)
		.where(and(allowed, eq(bankTransactions.bankId, bankId)))
		.orderBy(asc(bankTransactions.occurredOn), asc(bankTransactions.id));
	const rows = await (look ? query : query.for("update"));
	const history = await tx
		.select({
			transactionId: statementRows.transactionId,
			occurredOn: statementRows.occurredOn,
			cents: statementRows.cents,
			description: statementRows.description,
			externalId: statementRows.externalId,
			pending: statementRows.pending,
			format: statementImports.format,
			importId: statementRows.importId,
			rowNumber: statementRows.rowNumber,
		})
		.from(statementRows)
		.innerJoin(
			statementImports,
			eq(statementImports.id, statementRows.importId),
		)
		.where(and(allowed, eq(statementImports.bankId, bankId)));
	return { rows, history };
}

const later = (one?: MonthEnd | null, other?: MonthEnd | null) =>
	!!one && one.day > (other?.day ?? "");
// The same file means the same lines. Columns that only add to them may differ.
const refusalOf = (
	before: { format: string; mapping: StatementMapping | null },
	now: { format: string; mapping?: StatementMapping },
) =>
	before.format !== now.format
		? "This file was added before in another format."
		: otherColumns(before.mapping, now.mapping);
/**
 * What an import of a file would do with each row, without doing it. `dates`
 * holds the days of the rows by each column that has dates.
 */
export async function checkStatement(
	tx: Pick<Tx, "select">,
	allowed: SQL<boolean>,
	source: {
		bankId: string;
		digest: string;
		format: "csv" | "ofx";
		mapping?: StatementMapping;
		lines: StatementLine[];
		balance?: StatementPreview["balance"];
		dates: { column: string; lines: StatementLine[] }[];
	},
): Promise<StatementCheck> {
	const { bankId, digest, format, lines } = source;
	const [before] = await tx
		.select({
			id: statementImports.id,
			format: statementImports.format,
			mapping: statementImports.mapping,
			lastBalance: statementImports.lastBalance,
		})
		.from(statementImports)
		.where(
			and(
				allowed,
				eq(statementImports.bankId, bankId),
				eq(statementImports.digest, digest),
			),
		);
	const { rows, history } = await heldLines(tx, allowed, bankId, true);
	const here = new Map<string, number>();
	for (const row of rows) {
		const key = `${row.occurredOn}/${row.cents}`;
		here.set(key, (here.get(key) ?? 0) + 1);
	}
	const pairs = source.dates.map(({ column, lines }) => {
		const left = new Map(here);
		let count = 0;
		for (const line of lines) {
			const key = `${line.occurredOn}/${line.cents}`;
			const found = left.get(key) ?? 0;
			if (!found) continue;
			left.set(key, found - 1);
			count += 1;
		}
		return { column, rows: count };
	});
	// This changes the rows it is given, which nobody saves.
	const observations = before
		? readAgain(rows, history, before.id, lines)
		: classify(rows, history, bankId, format, lines).observations;
	const missing = missingFrom(rows, observations);
	const having = (key: Fillable) => missing.filter((row) => row[key]).length;
	return {
		before: !!before,
		refusal: before && refusalOf(before, source),
		missing: {
			lines: missing.length,
			checkNumber: having("checkNumber"),
			reference: having("reference"),
			externalId: having("externalId"),
		},
		gains: !!before && later(source.balance?.last, before.lastBalance),
		pairs,
		outcomes: Object.fromEntries(
			observations.map((row) => [row.rowNumber, row.outcome]),
		),
	};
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
	if (existing && source.format !== "feed") {
		const refusal = refusalOf(existing, source);
		if (refusal) throw new AccountingError(refusal);
		if (source.fill) {
			const { rows, history } = await heldLines(tx, allowed, source.bankId);
			await fillIn(
				tx,
				actor,
				allowed,
				existing.id,
				source.bankId,
				missingFrom(rows, readAgain(rows, history, existing.id, lines)),
			);
		}
		// What an earlier version did not read in the same file.
		const { balance, mapping } = source;
		const newer = later(balance?.last, existing.lastBalance);
		if (source.fill || newer)
			await tx
				.update(statementImports)
				.set({
					mapping: mapping ?? existing.mapping,
					monthEnds:
						existing.monthEnds ??
						(balance?.monthEnds.length ? balance.monthEnds : null),
					lastBalance: newer ? balance?.last : existing.lastBalance,
				})
				.where(and(allowed, eq(statementImports.id, existing.id)));
		return { id: existing.id, replayed: true };
	}
	let { digest } = source;
	if (source.format === "feed") {
		// The feed answers with the same lines again on a quiet day, which adds
		// nothing. But the same answer after a different one is news: a pending
		// line can leave the list and return.
		const [last, before] = await tx
			.select({ id: statementImports.id, digest: statementImports.digest })
			.from(statementImports)
			.where(
				and(
					allowed,
					eq(statementImports.bankId, bank.id),
					eq(statementImports.format, "feed"),
				),
			)
			.orderBy(desc(statementImports.createdAt))
			.limit(2);
		const after = (earlier: string) =>
			createHash("sha256").update(`${earlier}/${source.digest}`).digest("hex");
		if (
			last &&
			(last.digest === digest ||
				(before && last.digest === after(before.digest)))
		)
			return { id: last.id, replayed: true };
		if (existing && last) digest = after(last.digest);
	}
	const {
		rows: [receipt],
	} = await tx.execute<{ id: string }>(sql`
 insert into ${statementImports} (bank_id,format,mapping,digest,storage_key,byte_count,row_count,total_cents,month_ends,last_balance,actor_id,office_id)
 select ${source.bankId},${source.format},${source.mapping ? JSON.stringify(source.mapping) : null}::jsonb,${digest},${source.storageKey ?? null},
 ${source.byteCount},${lines.length},${total},${source.balance?.monthEnds.length ? JSON.stringify(source.balance.monthEnds) : null}::jsonb,
 ${source.balance?.last ? JSON.stringify(source.balance.last) : null}::jsonb,${actor.userId},${actor.officeId ?? null} where ${allowed} returning id`);
	if (!receipt) throw new AccountingError(unavailable);
	const { rows, history } = await heldLines(tx, allowed, source.bankId);
	const batch = classify(
		rows,
		history,
		source.bankId,
		source.format,
		lines,
		source.format === "feed" ? source.window : undefined,
	);
	const required = async (query: SQL, count: number) => {
		if (count && (await tx.execute(query)).rowCount !== count)
			throw new AccountingError(unavailable);
	};
	await required(
		sql`
 insert into ${bankTransactions} (id,bank_id,occurred_on,cents,description,external_id,check_number,reference,pending,candidate_id)
 select r.id,${source.bankId},r."occurredOn",r.cents,r.description,r."externalId",r."checkNumber",r.reference,r.pending,r."candidateId"
 from jsonb_to_recordset(${JSON.stringify(batch.created)}::jsonb) as r(id uuid,"occurredOn" date,cents bigint,description text,"externalId" text,"checkNumber" text,reference text,pending boolean,"candidateId" uuid)
 where ${allowed}`,
		batch.created.length,
	);
	await required(
		sql`
 update ${bankTransactions} t set occurred_on=r."occurredOn",cents=r.cents,description=r.description,external_id=r."externalId",
 check_number=coalesce(r."checkNumber",t.check_number),reference=coalesce(r.reference,t.reference),pending=r.pending,resolution=r.resolution,reason=r.reason,decided_at=r."decidedAt"
 from jsonb_to_recordset(${JSON.stringify(batch.updated)}::jsonb) as r(id uuid,"occurredOn" date,cents bigint,description text,"externalId" text,
 "checkNumber" text,reference text,pending boolean,resolution text,reason text,"decidedAt" timestamptz)
 where t.id=r.id and t.pending and t.bank_id=${source.bankId} and ${allowed}`,
		batch.updated.length,
	);
	await required(
		sql`
 insert into ${statementRows} (import_id,transaction_id,row_number,outcome,occurred_on,cents,description,external_id,check_number,reference,pending)
 select ${receipt.id},r."transactionId",r."rowNumber",r.outcome,r."occurredOn",r.cents,r.description,r."externalId",r."checkNumber",r.reference,r.pending
 from jsonb_to_recordset(${JSON.stringify(batch.observations)}::jsonb) as r("transactionId" uuid,"rowNumber" integer,outcome text,"occurredOn" date,cents bigint,description text,"externalId" text,"checkNumber" text,reference text,pending boolean)
 where ${allowed}`,
		batch.observations.length,
	);
	await logChange(tx, actor, "statement", receipt.id, "import", {
		bankId: source.bankId,
		count: lines.length,
	});
	if (source.fill)
		await fillIn(
			tx,
			actor,
			allowed,
			receipt.id,
			source.bankId,
			missingFrom(rows, batch.observations),
		);
	return { id: receipt.id, replayed: false };
}

/**
 * Keep the lines that could not be imported, with their reasons, until somebody
 * has looked at them. One that is readable now leaves the list. A file and the
 * feed number lines differently, so a memo one of them already showed is known
 * by its day and wording.
 */
export async function saveExceptions(
	tx: Tx,
	allowed: SQL<boolean>,
	bankId: string,
	lines: { externalId: string | null }[],
	aside: SetAside[],
) {
	const good = lines.flatMap(({ externalId }) =>
		externalId ? [externalId] : [],
	);
	const keys = aside.map((item) => item.lineKey);
	if (good.length)
		await tx
			.delete(feedExceptions)
			.where(
				and(
					allowed,
					eq(feedExceptions.bankId, bankId),
					inArray(feedExceptions.lineKey, good),
					keys.length ? notInArray(feedExceptions.lineKey, keys) : undefined,
				),
			);
	for (const item of aside)
		await tx.execute(sql`
 insert into ${feedExceptions} (bank_id,line_key,reason,occurred_on,amount,description)
 select ${bankId},${item.lineKey},${item.reason},${item.occurredOn}::date,${item.amount},${item.description} where ${allowed}
 and not exists(select 1 from ${feedExceptions} x where x.bank_id=${bankId} and x.reason='zero' and ${item.reason}='zero'
 and (x.line_key like 'file/%')<>(${item.lineKey} like 'file/%') and x.occurred_on=${item.occurredOn}::date
 and lower(x.description)=lower(${item.description}))
 on conflict (bank_id,line_key) do update set reason=excluded.reason,occurred_on=excluded.occurred_on,
 amount=excluded.amount,description=excluded.description,reviewed_by=null,reviewed_at=null
 where (${feedExceptions}.reason,${feedExceptions}.amount) is distinct from (excluded.reason,excluded.amount)`);
}
