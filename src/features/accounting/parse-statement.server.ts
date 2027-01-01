import {
	column,
	date,
	decimal,
	findHeader,
	normalizeHeader,
} from "@formless63/messy-table";
import { parse } from "csv-parse/sync";
import { parseStrict } from "ofx-js";
import { parseAmount } from "./journal";
import { AccountingError } from "./setup.server";
import {
	lineSchema,
	type StatementColumns,
	type StatementLine,
	type StatementMapping,
} from "./statements";

const invalid = "Check the statement format and column names.";
const fail = (message: string): never => {
	throw new AccountingError(message);
};

export function signedCents(value: string) {
	const normalized = value.replace(/(\.\d\d)0+$/, "$1");
	const amount = parseAmount(normalized.replace(/^[-+]/, ""));
	if (!amount) return fail("Use a nonzero USD amount in exact cents.");
	return normalized.startsWith("-") ? -amount : amount;
}

function decode(bytes: Uint8Array) {
	const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	return source.includes("\0") ? fail(invalid) : source;
}

function readGrid(source: string) {
	const grid: string[][] = parse(source, {
		bom: true,
		relax_column_count: true,
		max_record_size: 8192,
		to: 2051,
	});
	if (grid.length > 2050)
		fail("Use a statement with at most 2,000 transactions.");
	return grid;
}

const usual = {
	date: column([/^(post(ed|ing)?|trans(action)?|effective)? ?date\b/, "day"]),
	description: column([/descr/, /payee/, /memo/, /details/, /^name$/]),
	amount: column(/^(transaction |signed )?amount\b/),
	debit: column([/debit/, /withdraw/, /money out/]),
	credit: column([/^credit/, /credit amount/, /deposit/, /money in/]),
	externalId: column([/^(transaction|trans|fit) ?id$/, /^id$/]),
	reference: column([/check/, /reference|^ref\b/]),
	status: column(/^status$/),
};

// Read the column names of a CSV so a person can pick them from a list.
export function readColumns(bytes: Uint8Array): StatementColumns {
	try {
		const grid = readGrid(decode(bytes));
		const found = findHeader(grid, usual);
		const widest = Math.max(0, ...grid.map((row) => row.length));
		const start =
			found?.row ??
			grid.findIndex(
				(row) => row.length === widest && row.every((cell) => cell.trim()),
			);
		if (start < 0 || widest < 2) return fail(invalid);
		const columns = grid[start].map((cell) => cell.trim());
		const named = (key: keyof typeof usual) =>
			columns[found?.positions.get(key) ?? -1] || undefined;
		const amount = named("amount");
		const guess: StatementColumns["guess"] = {
			date: named("date"),
			description: named("description"),
			reference: named("reference"),
			externalId: named("externalId"),
			...(amount
				? { amount }
				: { debit: named("debit"), credit: named("credit") }),
		};
		const sample = grid
			.slice(start + 1)
			.filter((row) => row.some((cell) => cell.trim()))
			.slice(0, 50);
		const dates = sample.map(
			(row) => row[found?.positions.get("date") ?? -1] ?? "",
		);
		const parts = dates.map((day) => day.split(/[/.-]/).map(Number));
		guess.order = dates.every((day) => /^\d{4}-/.test(day.trim()))
			? "iso"
			: parts.some(([first]) => first > 12)
				? "dmy"
				: "mdy";
		return {
			columns: [...new Set(columns.filter(Boolean))],
			sample: sample.slice(0, 3),
			guess,
		};
	} catch (error) {
		if (error instanceof AccountingError) throw error;
		return fail(invalid);
	}
}

function csvRows(source: string, mapping: StatementMapping) {
	const grid = readGrid(source);
	const { order, ...chosen } = mapping;
	const mapped = Object.fromEntries(
		Object.entries(chosen).filter(([, name]) => name),
	) as Record<string, string>;
	const columns = Object.fromEntries(
		Object.entries(mapped).map(([key, name]) => [
			key,
			column(name, { required: true }),
		]),
	);
	const header = findHeader(grid, columns);
	if (!header) return fail(invalid);
	const titles = grid[header.row].map(normalizeHeader);
	if (
		Object.values(mapped).some(
			(name) => titles.filter((t) => t === normalizeHeader(name)).length !== 1,
		)
	)
		fail("Choose a unique header for each column.");
	const readDate = date(order === "iso" ? {} : { order });
	const money = decimal();
	const lines: StatementLine[] = [];
	for (let index = header.row + 1; index < grid.length; index++) {
		const cells = grid[index];
		if (cells.every((value) => !value.trim())) continue;
		const get = (key: string) =>
			cells[header.positions.get(key) ?? -1]?.trim() ?? "";
		try {
			if (cells.length !== titles.length) fail(invalid);
			const status = get("status").toLowerCase();
			if (
				mapping.status &&
				!["pending", "posted", "cleared", "complete", "completed"].includes(
					status,
				)
			)
				fail(invalid);
			const read = (value: string) => {
				if (!value || value === "-") return 0;
				const parsed = money(value);
				if (parsed.value === null || parsed.problem) return fail(invalid);
				return /^[-+]?0+(\.0+)?$/.test(parsed.value)
					? 0
					: signedCents(parsed.value);
			};
			const debit = read(get("debit")),
				credit = read(get("credit"));
			if ((debit && credit) || debit < 0 || credit < 0) fail(invalid);
			const cents = mapping.amount ? read(get("amount")) : credit - debit;
			lines.push(
				lineSchema.parse({
					rowNumber: index + 1,
					description: [
						get("description"),
						mapping.reference && get("reference"),
					]
						.filter(Boolean)
						.join(" · "),
					occurredOn: readDate(get("date")).value,
					externalId: get("externalId") || null,
					cents,
					pending: status === "pending",
				}),
			);
		} catch {
			fail(`Check date, amount, description and status on row ${index + 1}.`);
		}
	}
	return { lines };
}

function array<T>(value: T | T[] | undefined) {
	return value === undefined ? [] : Array.isArray(value) ? value : [value];
}
function ofxRows(source: string, kind: string) {
	const response = parseStrict(source).OFX.BANKMSGSRSV1?.STMTTRNRS;
	if (!response || Array.isArray(response) || !response.STMTRS)
		return fail("Choose a single bank statement.");
	const statement = response.STMTRS;
	if (
		statement.CURDEF !== "USD" ||
		statement.BANKACCTFROM.ACCTTYPE.toLowerCase() !== kind
	)
		fail("Check the bank account type and USD currency.");
	const posted = array(statement.BANKTRANLIST?.STMTTRN);
	const pending = array(statement.BANKTRANLISTP?.STMTTRNP);
	const lines = [...posted, ...pending].map((line, index) => {
		const isPosted = "DTPOSTED" in line;
		if (line.CURRENCY || "CORRECTACTION" in line || "CORRECTFITID" in line)
			fail("Foreign currency and correction records require manual review.");
		const raw = isPosted ? line.DTPOSTED : line.DTTRAN;
		if (!/^\d{8}(?:\d{6})?(?:\.\d+)?(?:\[[^\]]+\])?$/.test(raw)) fail(invalid);
		return lineSchema.parse({
			rowNumber: index + 1,
			cents: signedCents(line.TRNAMT),
			occurredOn: `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`,
			description:
				[line.NAME, line.MEMO, line.REFNUM].filter(Boolean).join(" · ") ||
				line.TRNTYPE,
			externalId: isPosted ? line.FITID : (line.REFNUM ?? null),
			pending: !isPosted,
		});
	});
	return { lines, bankSuffix: statement.BANKACCTFROM.ACCTID.slice(-4) };
}

export function parseStatement(
	bytes: Uint8Array,
	kind: string,
	mapping?: StatementMapping,
): { lines: StatementLine[]; totalCents: number; bankSuffix?: string } {
	try {
		const source = decode(bytes);
		const parsed = mapping ? csvRows(source, mapping) : ofxRows(source, kind);
		return { ...parsed, totalCents: controlTotal(parsed.lines) };
	} catch (error) {
		if (error instanceof AccountingError) throw error;
		return fail(invalid);
	}
}

export function controlTotal(lines: StatementLine[]) {
	if (lines.length > 2000)
		fail("Use a statement with at most 2,000 transactions.");
	const totalCents = Number(
		lines.reduce((sum, line) => sum + BigInt(line.cents), 0n),
	);
	if (!Number.isSafeInteger(totalCents))
		fail("The statement total is outside the supported range.");
	return totalCents;
}
