import { createHash } from "node:crypto";
import {
	column,
	date,
	decimal,
	findHeader,
	normalizeHeader,
} from "@formless63/messy-table";
import { parse } from "csv-parse/sync";
import { parseStrict } from "ofx-js";
import type { z } from "zod";
import { parseAmount } from "./journal";
import { AccountingError } from "./setup.server";
import {
	lineSchema,
	type MonthEnd,
	noText,
	type SetAside,
	type StatementColumns,
	type StatementLine,
	type StatementMapping,
	type StatementPreview,
	usedTwice,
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

const isZero = (value: string) => /^[-+]?0+(\.0+)?$/.test(value);
// A memo of $0.00 moves no money, and a journal line needs an amount. It is set
// aside instead of refusing the file it came in. Its day and text still have to
// be readable, because that is all it says.
const memoSchema = lineSchema.omit({ cents: true });
function memos() {
	const found = new Map<string, SetAside>();
	const copies = new Map<string, number>();
	return {
		found,
		add(amount: string, line: z.input<typeof memoSchema>) {
			const { externalId, occurredOn, description } = memoSchema.parse(line);
			// Without an ID, the same memo in an overlapping file has the same key,
			// and two in one file have two.
			const own = JSON.stringify([occurredOn, description]);
			const copy = (copies.get(own) ?? 0) + 1;
			copies.set(own, copy);
			const lineKey = `file/${externalId ?? createHash("sha256").update(`${own}/${copy}`).digest("hex")}`;
			found.set(lineKey, {
				lineKey,
				reason: "zero",
				occurredOn,
				amount,
				description,
			});
		},
	};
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
	checkNumber: column([/^(check|chk|ck)( ?(number|no|num|#))?\b/, /check/]),
	reference: column([/reference|^ref\b/]),
	status: column([/^(posting |transaction )?status$/]),
	balance: column([/^(running |ledger |account )?balance\b/]),
};
const isDates = (values: string[]) => {
	const filled = values.map((value) => value.trim()).filter(Boolean);
	return (
		filled.length > 0 &&
		filled.every((value) =>
			/^(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})\b/.test(value),
		)
	);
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
			checkNumber: named("checkNumber"),
			reference: named("reference"),
			balance: named("balance"),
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
		const at = found?.positions.get("status") ?? -1;
		// Only words that say whether a row is posted.
		if (
			sample.every((row) =>
				states.includes((row[at] ?? "").trim().toLowerCase()),
			)
		)
			guess.status = named("status");
		guess.order = dates.every((day) => /^\d{4}-/.test(day.trim()))
			? "iso"
			: parts.some(([first]) => first > 12)
				? "dmy"
				: "mdy";
		return {
			columns: [...new Set(columns.filter(Boolean))],
			dates: [
				...new Set(
					columns.filter(
						(name, index) =>
							name && isDates(sample.map((row) => row[index] ?? "")),
					),
				),
			],
			sample: sample.slice(0, 3),
			guess,
		};
	} catch (error) {
		if (error instanceof AccountingError) throw error;
		return fail(invalid);
	}
}

const states = ["pending", "posted", "cleared", "complete", "completed"];
function csvRows(source: string, mapping: StatementMapping) {
	const twice = usedTwice(mapping);
	if (twice) fail(twice);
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
	const aside = memos();
	// Each row that moved money, with the balance behind it.
	const running: Running[] = [];
	for (let index = header.row + 1; index < grid.length; index++) {
		const cells = grid[index];
		if (cells.every((value) => !value.trim())) continue;
		const get = (key: string) =>
			cells[header.positions.get(key) ?? -1]?.trim() ?? "";
		try {
			if (cells.length !== titles.length) fail(invalid);
			const status = get("status").toLowerCase();
			if (mapping.status && !states.includes(status)) fail(invalid);
			// An empty amount is a mistake. Only a written zero is a memo.
			let written = "";
			const read = (value: string) => {
				if (!value || value === "-") return 0;
				const parsed = money(value);
				if (parsed.value === null || parsed.problem) return fail(invalid);
				if (!isZero(parsed.value)) return signedCents(parsed.value);
				written ||= parsed.value;
				return 0;
			};
			const debit = read(get("debit")),
				credit = read(get("credit"));
			if ((debit && credit) || debit < 0 || credit < 0) fail(invalid);
			const cents = mapping.amount ? read(get("amount")) : credit - debit;
			const line = {
				rowNumber: index + 1,
				// A bank can leave a check without a text.
				description:
					get("description") ||
					(get("checkNumber") ? `Check ${get("checkNumber")}` : noText),
				checkNumber: /[1-9]/.test(get("checkNumber"))
					? get("checkNumber").replace(/^0+(?=\d)/, "")
					: null,
				reference: get("reference") || null,
				occurredOn: readDate(get("date")).value ?? "",
				externalId: get("externalId") || null,
				pending: status === "pending",
			};
			if (!cents && written) aside.add(written, line);
			else lines.push(lineSchema.parse({ ...line, cents }));
			if (cents && mapping.balance && !line.pending) {
				const { value } = money(get("balance"));
				if (value !== null)
					running.push({
						day: line.occurredOn,
						cents,
						balance: isZero(value) ? 0 : signedCents(value),
					});
			}
		} catch {
			fail(`Check date, amount, description and status on row ${index + 1}.`);
		}
	}
	return {
		lines,
		aside: [...aside.found.values()],
		...(running.length ? { balance: checkBalance(running) } : {}),
	};
}

type Running = { day: string; cents: number; balance: number };
/**
 * Adds the amounts of a file up against its running balance. A file can list
 * the newest row first. Without a disagreement, the balance at the end of each
 * month that is over in the file is what a statement would say, and the last
 * one is what the bank held that day.
 */
export function checkBalance(rows: Running[]) {
	const wrongIn = (list: Running[]) =>
		list.filter(
			(row, index) =>
				index > 0 && list[index - 1].balance + row.cents !== row.balance,
		).length;
	const turned = [...rows].reverse();
	const newestFirst =
		rows[0].day === rows[rows.length - 1].day
			? wrongIn(turned) < wrongIn(rows)
			: rows[0].day > rows[rows.length - 1].day;
	const ordered = newestFirst ? turned : rows;
	const wrong = wrongIn(ordered);
	const monthEnds: MonthEnd[] = [];
	// Days out of order would put a row in the wrong month.
	const inOrder = ordered.every(
		(row, index) => !index || ordered[index - 1].day <= row.day,
	);
	if (!wrong && inOrder)
		for (const [index, row] of ordered.entries()) {
			const next = ordered[index + 1];
			if (!next) break;
			const month = (day: string) => day.slice(0, 7);
			let day = row.day;
			// A month without a row ends with the balance before it.
			while (month(day) < month(next.day)) {
				const [year, number] = day.split("-").map(Number);
				const last = new Date(Date.UTC(year, number, 0));
				monthEnds.push({
					day: last.toISOString().slice(0, 10),
					cents: row.balance,
				});
				day = new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 10);
			}
		}
	const end = ordered[ordered.length - 1];
	return {
		rows: ordered.length,
		wrong,
		monthEnds,
		...(!wrong && inOrder
			? { last: { day: end.day, cents: end.balance } }
			: {}),
	};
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
	const aside = memos();
	const lines = [...posted, ...pending].flatMap((line, index) => {
		const isPosted = "DTPOSTED" in line;
		if (line.CURRENCY || "CORRECTACTION" in line || "CORRECTFITID" in line)
			fail("Foreign currency and correction records require manual review.");
		const raw = isPosted ? line.DTPOSTED : line.DTTRAN;
		if (!/^\d{8}(?:\d{6})?(?:\.\d+)?(?:\[[^\]]+\])?$/.test(raw)) fail(invalid);
		const values = {
			rowNumber: index + 1,
			occurredOn: `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`,
			description:
				[line.NAME, line.MEMO].filter(Boolean).join(" · ") || line.TRNTYPE,
			checkNumber:
				("CHECKNUM" in line ? line.CHECKNUM : undefined)?.replace(
					/^0+(?=\d)/,
					"",
				) || null,
			reference: line.REFNUM || null,
			externalId: isPosted ? line.FITID : (line.REFNUM ?? null),
			pending: !isPosted,
		};
		if (isZero(line.TRNAMT)) {
			aside.add(line.TRNAMT, values);
			return [];
		}
		return [lineSchema.parse({ ...values, cents: signedCents(line.TRNAMT) })];
	});
	return {
		lines,
		aside: [...aside.found.values()],
		bankSuffix: statement.BANKACCTFROM.ACCTID.slice(-4),
	};
}

export function parseStatement(
	bytes: Uint8Array,
	kind: string,
	mapping?: StatementMapping,
): Omit<StatementPreview, "confirmation" | "check"> {
	try {
		const source = decode(bytes);
		const parsed = mapping ? csvRows(source, mapping) : ofxRows(source, kind);
		if (parsed.lines.length + parsed.aside.length > 2000)
			fail("Use a statement with at most 2,000 transactions.");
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
