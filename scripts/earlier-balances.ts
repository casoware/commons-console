// Operator-only. See docs/MIGRATION-PREVIEWS.md before running this.
import { parseArgs } from "node:util";
import { parse } from "csv-parse/sync";
import { db } from "../src/db";
import {
	readDecisions,
	sheetColumns,
	taken,
} from "../src/features/payments/earlier";
import {
	convertEarlier,
	exportEarlier,
	operatorFor,
	report,
} from "../src/features/payments/earlier.server";
import { transferConfig } from "../src/integrations/import-export/config.server";
import { exportCsv } from "../src/integrations/import-export/csv.server";
import { isPublic, PublicError } from "../src/lib/public-error";

const usage =
	"Use --as <email> with --export to write the sheet, or give the completed sheet on standard input, first with --dry-run.";
function options() {
	try {
		const { values } = parseArgs({
			options: {
				as: { type: "string" },
				export: { type: "boolean", default: false },
				"dry-run": { type: "boolean", default: false },
			},
		});
		if (values.as && !(values.export && values["dry-run"]))
			return { ...values, as: values.as };
	} catch {}
	throw new PublicError(usage);
}
async function sheet() {
	const { maxBytes, maxRows } = transferConfig();
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of process.stdin) {
		size += chunk.length;
		if (size > maxBytes) throw new PublicError("The sheet is too large.");
		chunks.push(Buffer.from(chunk));
	}
	let rows: Record<string, string>[];
	try {
		rows = parse(Buffer.concat(chunks), {
			bom: true,
			columns: (names: string[]) =>
				names.map((name) => name.trim().toLowerCase()),
			skip_records_with_empty_values: true,
			to: maxRows + 1,
		});
	} catch {
		throw new PublicError("The sheet is not a CSV file with one header row.");
	}
	if (!rows.length) throw new PublicError(`The sheet is empty. ${usage}`);
	if (rows.length > maxRows)
		throw new PublicError("The sheet has too many rows.");
	const missing = taken.filter((name) => !(name in rows[0]));
	if (missing.length)
		throw new PublicError(
			`The sheet lacks these columns: ${missing.join(", ")}.`,
		);
	return rows;
}

try {
	const { as, export: writes, "dry-run": dryRun } = options();
	const actor = await operatorFor(db, as);
	if (writes) {
		const rows = await exportEarlier(actor, db);
		process.stdout.write(
			exportCsv(
				rows.map((row) => sheetColumns.map((name) => row[name])),
				sheetColumns,
				transferConfig(),
			),
		);
		console.error(
			`${rows.filter((row) => row.type === "home").length} homes, ${rows.length} rows.`,
		);
	} else {
		const { decisions, problems } = readDecisions(await sheet());
		const outcome = problems.length
			? { results: [], problems, applied: false }
			: await convertEarlier(actor, decisions, dryRun, db);
		for (const line of report(outcome)) console.info(line);
		if (outcome.problems.length) process.exitCode = 1;
	}
} catch (error) {
	// A fault says nothing of its own here: its text can hold a statement.
	console.error(
		isPublic(error)
			? error.message
			: "This stopped on a fault. Homes that were finished before it stay changed. Check the database, then give the same sheet again: it goes on from there.",
	);
	process.exitCode = 1;
} finally {
	await db.$client.end();
}
