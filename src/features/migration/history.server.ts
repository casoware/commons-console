import {
	and,
	asc,
	desc,
	eq,
	getTableColumns,
	ilike,
	inArray,
	isNull,
	or,
	sql,
} from "drizzle-orm";
import {
	archiveRecords as archive,
	association,
	journalLines,
	properties,
	rosterPreviews,
	migrationRuns as runs,
} from "#/db/schema";
import type { Actor } from "../access/access-sql.server";
import { fingerprint, lockBilling } from "../billing/context.server";
import { originals } from "../billing/paper.server";
import { finder } from "../properties/address";
import { referenceOf } from "../references/references.server";
import { accounts } from "./accounts.server";
import { type Context, nothing, permission } from "./batch.server";
import { fees } from "./fees.server";
import {
	access,
	audit,
	author,
	check,
	type Database,
	grids,
	store,
} from "./files.server";
import type { HistoryAction, Options, Result } from "./history-model";
import {
	balancesAt,
	declare,
	declared,
	settles,
	yearsAt,
} from "./opening.server";
import { publicRecords } from "./public.server";
import { publicUses } from "./public-model";
import { records } from "./records.server";
import { roster } from "./roster.server";
import { titles } from "./titles.server";
import { undo } from "./undo.server";

type Books = typeof originals;
// Thrown to roll back a rehearsal. The batch ran in full, so the result is what
// applying it would do.
class Rehearsed extends Error {
	constructor(readonly result: Result) {
		super("Rehearsed");
	}
}
const rights = {
	roster: ["properties.correct"],
	records: [],
	fees: ["accounting.view", "accounting.post", "accounting.correct"],
	accounts: ["accounting.view", "accounting.correct"],
	parcels: ["properties.correct"],
	transfers: ["properties.correct"],
	instruments: ["properties.correct"],
	filings: ["properties.correct"],
	// It ends ownership and access, like a completed sale does.
	titles: ["properties.correct", "properties.transfer"],
};
const batches = {
	roster,
	records,
	fees,
	accounts,
	parcels: publicRecords,
	transfers: publicRecords,
	instruments: publicRecords,
	filings: publicRecords,
	titles,
};
async function segmentOf(tx: Context["tx"], a: Actor, { plan }: Options) {
	// Each review of the roster is its own batch of the deed behind it.
	if (plan.type === "titles")
		return `titles-${fingerprint(plan.homes).slice(0, 24)}`;
	if (plan.type !== "roster")
		return `${plan.type === "records" ? "sheet" : plan.type}-${plan.sheet}`;
	const [preview] = await tx
		.select({ layout: rosterPreviews.layout })
		.from(rosterPreviews)
		.where(and(access(a), eq(rosterPreviews.id, plan.previewId)));
	return preview?.layout.sheet ? `roster-${preview.layout.sheet}` : "roster";
}

// How a public record was read. Its rows join what is on record, so a sheet can
// be read again with another mapping. So can fees: each payment gets its fee
// once. Money and people cannot.
const reading = ({ plan }: Options) =>
	(Object.hasOwn(publicUses, plan.type) || plan.type === "fees") &&
	"mapping" in plan
		? fingerprint({ ...plan, rows: null }).slice(0, 16)
		: "";
// The same answer for the first application and for every retry.
const receipt = (
	run: Pick<typeof runs.$inferSelect, "id" | "totals" | "snapshot" | "created">,
): Result => ({
	id: run.id,
	totals: run.totals,
	snapshot: run.snapshot,
	created: run.created,
	blockers: [],
	warnings: [],
	rows: [],
	postings: [],
});

async function postings(
	c: Context,
	runId: string,
): Promise<Result["postings"]> {
	const sum = (side: string) =>
		sql<string>`coalesce(sum(${journalLines.cents}) filter (where ${journalLines.side}=${side}),0)::text`;
	return c.tx
		.select({
			fund: journalLines.fundCode,
			account: journalLines.accountCode,
			name: journalLines.accountName,
			debit: sum("debit"),
			credit: sum("credit"),
		})
		.from(journalLines)
		.where(
			and(
				permission(c.a, ["accounting.view"]),
				// The rows of one invoice share its entry.
				sql`exists(select 1 from ${archive} where ${archive.entryId}=${journalLines.entryId} and ${archive.runId}=${runId})`,
			),
		)
		.groupBy(
			journalLines.fundCode,
			journalLines.accountCode,
			journalLines.accountName,
		)
		.orderBy(asc(journalLines.fundCode), asc(journalLines.accountCode));
}

export async function migrateHistory(
	db: Database,
	a: Actor,
	input: HistoryAction,
	files = store,
	books: Books = originals,
): Promise<Result | null> {
	const keys: string[] = [];
	try {
		return await db.transaction(
			async (tx) => {
				const allowed =
					input.kind === "rehearse" || input.kind === "apply"
						? permission(a, rights[input.options.plan.type])
						: access(a);
				// Every batch, undo and declaration takes this lock, so they run one
				// after another.
				const settings = await lockBilling(tx, allowed);
				if (input.kind === "resolve") {
					const [updated] = await tx
						.update(archive)
						.set({
							resolvedAt: new Date(),
							resolvedBy: a.userId,
							resolution: input.reason,
						})
						.where(
							and(
								allowed,
								eq(archive.id, input.id),
								eq(archive.category, "request"),
								isNull(archive.resolvedAt),
							),
						)
						.returning({ id: archive.id });
					check(updated);
					await audit(tx, a, "archive_record", updated.id, "resolve");
					return null;
				}
				if (input.kind === "undo") {
					await undo(tx, a, input);
					return null;
				}
				const history = await tx
					.select()
					.from(runs)
					.where(and(allowed, isNull(runs.undoneAt)));
				if (input.kind === "declare") {
					await declare(tx, a, input, settings.today, history);
					return null;
				}
				const { options } = input;
				const { sourceId, plan, cutover, strategy } = options;
				const sheet = await segmentOf(tx, a, options);
				const before = history.filter(
					(r) =>
						r.sourceId === sourceId &&
						(r.segment === sheet ||
							(!!reading(options) && r.segment.startsWith(`${sheet}-`))),
				);
				const prior = before.find(
					(r) => reading(r.options) === reading(options),
				);
				const segment =
					before.length && reading(options)
						? `${sheet}-${reading(options)}`
						: sheet;
				if (prior) {
					check(
						fingerprint(prior.options) === fingerprint(options),
						"This sheet is already applied. Undo its batch before importing it again.",
					);
					if (input.kind === "apply") return receipt(prior);
					return {
						...receipt(prior),
						applied: {
							at: prior.createdAt,
							financial: prior.financial,
							kept:
								prior.financial && (await declared(tx, allowed))
									? "The opening is declared complete, so its postings stay. Correct single records in Billing or Accounting."
									: history.some((r) => r.createdAt > prior.createdAt)
										? "To undo it, undo the later batches first, in Import history."
										: null,
						},
					};
				}
				const opening = await declared(tx, allowed);
				if (plan.type === "records") {
					check(
						cutover && cutover <= settings.today,
						"Cutover must not be in the future.",
					);
					check(
						!opening ||
							(opening.cutover === cutover && opening.strategy === strategy),
						"Use the cutover and strategy of the declared opening.",
					);
				}
				const { bytes, source } = await files.read(tx, a, sourceId);
				const c: Context = {
					tx,
					a,
					allowed,
					options,
					data: await grids(source.kind, bytes),
					files,
					books:
						input.kind === "rehearse"
							? { ...books, putObject: async () => {} }
							: books,
					keys,
					today: settings.today,
					rehearsal: input.kind === "rehearse",
					created: nothing(),
				};
				const batch = await batches[plan.type](c);
				const { totals, rows, blockers, financial, signature } = batch;
				const { warnings = [] } = batch;
				if (financial && opening)
					blockers.unshift(
						"The opening is declared complete. Record later corrections in Billing or Accounting.",
					);
				if (
					settles({ options, totals }) &&
					history.some(
						(r) =>
							settles(r) &&
							(r.options.strategy !== strategy ||
								r.options.cutover !== cutover),
					)
				)
					blockers.unshift(
						"Batches with money already use another cutover or strategy. Use the same, or undo them first.",
					);
				const snapshot = fingerprint({
					digest: source.digest,
					options,
					totals,
					warnings,
					signature,
				});
				const result = { totals, snapshot, blockers, warnings, rows };
				if (input.kind === "rehearse") {
					if (blockers.length)
						return { ...result, id: null, created: null, postings: [] };
				} else {
					const { confirmation } = input;
					check(
						!blockers.length &&
							confirmation.snapshot === snapshot &&
							confirmation.rows === totals.rows &&
							confirmation.debits === totals.debits &&
							confirmation.archived === (totals.archived ?? "0") &&
							confirmation.attachments === totals.attachments,
						"Totals or sources changed. Rehearse again before applying.",
					);
					check(
						!warnings.length || confirmation.accepted,
						"Read and accept the points to check before applying.",
					);
					if (warnings.length) totals.accepted = warnings;
				}
				const [run] = await tx
					.insert(runs)
					.values({
						...author(a),
						// The time under the lock, so that the order of batches is the
						// order in which they were applied.
						createdAt: sql`clock_timestamp()`,
						sourceId,
						segment,
						options,
						totals,
						snapshot,
						financial,
					})
					.returning({ id: runs.id });
				await batch.write(run.id);
				const { created } = c;
				if (c.rehearsal)
					throw new Rehearsed({
						...result,
						id: null,
						created,
						postings: await postings(c, run.id),
					});
				await tx.update(runs).set({ created }).where(eq(runs.id, run.id));
				await audit(tx, a, "migration_run", run.id, "apply", {
					accepted: warnings.length,
				});
				return receipt({ id: run.id, totals, snapshot, created });
			},
			{ isolationLevel: "serializable" },
		);
	} catch (error) {
		if (error instanceof Rehearsed) return error.result;
		for (const key of keys) await books.deleteObject(key);
		throw error;
	}
}

export async function archiveData(db: Database, a: Actor, query: string) {
	const gate = access(a);
	const search = `%${query}%`;
	const [grant] = await db
		.select({
			books: permission(a, ["accounting.view"]),
			declare: permission(a, ["accounting.view", "accounting.post"]),
		})
		.from(association)
		.where(gate);
	check(grant);
	const found = finder(query);
	const homes = (
		await db
			.select({ id: properties.id, street: properties.streetAddress })
			.from(properties)
			.where(gate)
	)
		.filter((home) => found(home.street))
		.map((home) => home.id);
	const history = await db
		.select()
		.from(runs)
		.where(gate)
		.orderBy(desc(runs.createdAt));
	const active = history.filter((r) => !r.undoneAt);
	const opening = await declared(db, gate);
	// The cutover in force: declared, or that of the batches with money.
	const basis = opening ?? active.find(settles)?.options;
	return {
		runs: history,
		latest: active[0]?.id ?? null,
		opening,
		basis:
			basis?.strategy && basis.cutover
				? { strategy: basis.strategy, cutover: basis.cutover }
				: null,
		mayDeclare: grant.declare,
		// Accounts only. The operator enters the balances from the statements.
		balances:
			grant.declare && !opening && basis?.cutover
				? (await balancesAt(db, a, basis.cutover)).map(
						({ cents: _cents, ...account }) => account,
					)
				: [],
		// For comparison only, with the yearly reports of the earlier system.
		years:
			grant.declare && !opening && basis?.strategy === "full" && basis.cutover
				? await yearsAt(db, a, basis.cutover)
				: [],
		rows: await db
			.select({
				...getTableColumns(archive),
				street: properties.streetAddress,
				// Whether the source gave the ID, or only the row tells them apart.
				numbered: sql<boolean>`not (${runs.options}->'plan'->>'type'='records' and not ${runs.options}->'plan'->'mapping' ? 'id')`,
			})
			.from(archive)
			.innerJoin(runs, eq(runs.id, archive.runId))
			.leftJoin(properties, eq(properties.id, archive.propertyId))
			.where(
				and(
					gate,
					or(
						...[
							archive.external,
							archive.label,
							archive.category,
							archive.lot,
							archive.person,
							archive.details,
							referenceOf(archive.id),
						].map((field) => ilike(field, search)),
						inArray(archive.propertyId, homes),
					),
				),
			)
			.orderBy(desc(archive.day), archive.id)
			.limit(100),
	};
}
