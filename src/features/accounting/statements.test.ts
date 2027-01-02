import { expect, test } from "vitest";
import { parseStatement, readColumns } from "./parse-statement.server";
import { suggestMapping } from "./simplefin";
import { observations } from "./simplefin-client.server";
import {
	mappingSchema,
	otherColumns,
	rememberedMapping,
	saidCheck,
	usedTwice,
} from "./statements";

const bytes = (source: string) => new TextEncoder().encode(source);
test("signed amounts and pending statuses survive reordered statement columns and a preamble", () => {
	const mapping = {
		date: "Day",
		amount: "Amount",
		description: "Payee",
		status: "State",
		order: "mdy",
	} as const;
	const statement = (amount: string, status: string) =>
		bytes(
			`Bank statement\nPayee,Amount,Day,State\nDeposit,"1,001.50",3/1/2024,posted\nFee,${amount},3/2/2024,${status}`,
		);
	const result = parseStatement(
		statement("(1.25)", "pending"),
		"checking",
		mapping,
	);
	expect(result.totalCents).toBe(100025);
	expect(result.lines[1]).toMatchObject({
		rowNumber: 4,
		occurredOn: "2024-03-02",
		pending: true,
		cents: -125,
	});
	expect(() =>
		parseStatement(statement("1.001", "posted"), "checking", mapping),
	).toThrow();
	expect(() =>
		parseStatement(statement("1.00", "uncertain"), "checking", mapping),
	).toThrow();
});
test("columns are offered from the file's own header and a quiet month has no rows", () => {
	const header = "Posted Date,Payee,Check No.,Withdrawals,Deposits";
	const source = bytes(
		`Account activity\n${header}\n03/05/2024,Landscaping,1041,350.00,\n03/06/2024,Mobile deposit,,,125.00`,
	);
	const { columns, sample, guess } = readColumns(source);
	expect(columns).toEqual(header.split(","));
	expect(sample[0]).toEqual([
		"03/05/2024",
		"Landscaping",
		"1041",
		"350.00",
		"",
	]);
	expect(guess).toMatchObject({
		date: "Posted Date",
		description: "Payee",
		checkNumber: "Check No.",
		debit: "Withdrawals",
		credit: "Deposits",
		order: "mdy",
	});
	const mapping = mappingSchema.parse(guess);
	const { lines } = parseStatement(source, "checking", mapping);
	expect(
		lines.map((line) => [line.cents, line.description, line.checkNumber]),
	).toEqual([
		[-35000, "Landscaping", "1041"],
		[12500, "Mobile deposit", null],
	]);
	expect(parseStatement(bytes(header), "checking", mapping)).toMatchObject({
		lines: [],
		totalCents: 0,
	});
});
test("OFX preserves external identity, exact cents and the written date", () => {
	const source = bytes(
		"<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD</CURDEF><BANKACCTFROM><ACCTID>0001</ACCTID><ACCTTYPE>SAVINGS</ACCTTYPE></BANKACCTFROM><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20240408000000</DTPOSTED><TRNAMT>-8.95</TRNAMT><FITID>0005</FITID><NAME>Bank fee</NAME></STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>",
	);
	expect(parseStatement(source, "savings").lines[0]).toMatchObject({
		externalId: "0005",
		occurredOn: "2024-04-08",
		cents: -895,
	});
	expect(() => parseStatement(source, "checking")).toThrow();
});
test("pending feed activity uses the transaction date in the association time zone", () => {
	const sample = {
		transactions: [
			{
				id: "sample",
				posted: 0,
				pending: true,
				amount: "-0.01",
				description: "Fee",
				transacted_at: Date.UTC(2024, 1, 1, 1) / 1000,
			},
		],
	};
	expect(observations(sample, "America/New_York").lines[0]).toMatchObject({
		occurredOn: "2024-01-31",
		cents: -1,
		pending: true,
	});
});
test("a register is suggested for a feed account only when one clearly fits", () => {
	const bank = (
		id: string,
		kind: "checking" | "savings",
		lastDigits: string | null,
		institution: string | null = "Maple Savings Bank",
	) => ({ id, name: id, kind, lastDigits, institution });
	const choice = (name: string, institution = "Maple Savings Bank") => ({
		key: name,
		name,
		institution,
	});
	const suggested = (
		choices: ReturnType<typeof choice>[],
		banks: ReturnType<typeof bank>[],
	) =>
		[...suggestMapping(choices, banks)].map(([key, { bankId }]) => [
			key,
			bankId,
		]);
	const accounts = [choice("Checking (4321)"), choice("360 Savings")];
	expect(
		suggested(accounts, [
			bank("one", "checking", "4321", null),
			bank("two", "savings", "8765"),
		]),
	).toEqual([
		["Checking (4321)", "one"],
		["360 Savings", "two"],
	]);
	// Other digits are another account, whatever else agrees.
	expect(suggested(accounts, [bank("one", "checking", "9999")])).toEqual([]);
	// Two that fit equally well are left to the person.
	expect(
		suggested(accounts, [
			bank("one", "savings", null),
			bank("two", "savings", null),
		]),
	).toEqual([]);
	expect(
		suggested(
			[choice("Savings", "Hollow Credit Union")],
			[bank("one", "savings", null)],
		),
	).toEqual([]);
});

test("a file keeps the check and reference numbers apart and its balance is added up", () => {
	const source = bytes(
		[
			"Transaction ID,Posting Date,Effective Date,Type,Status,Amount,Check Number,Reference Number,Description,Category,Balance",
			"9,2/3/2026,2/1/2026,Debit,Posted,-20.00,,88120,Power company,Utilities,1030.00",
			"8,1/30/2026,1/30/2026,Check,Posted,-50.00,001041,70001,,,1050.00",
			"7,1/5/2026,1/4/2026,Credit,Posted,100.00,0,70000,Deposit,,1100.00",
		].join("\n"),
	);
	const { dates, guess } = readColumns(source);
	expect(dates).toEqual(["Posting Date", "Effective Date"]);
	expect(guess).toMatchObject({
		date: "Posting Date",
		checkNumber: "Check Number",
		reference: "Reference Number",
		externalId: "Transaction ID",
		balance: "Balance",
	});
	const mapping = mappingSchema.parse(guess);
	const { lines, balance } = parseStatement(source, "checking", mapping);
	expect(
		lines.map((line) => [line.description, line.checkNumber, line.reference]),
	).toEqual([
		["Power company", null, "88120"],
		["Check 001041", "1041", "70001"],
		["Deposit", null, "70000"],
	]);
	// The newest is first in the file, and February is not over in it.
	expect(balance).toEqual({
		rows: 3,
		wrong: 0,
		monthEnds: [{ day: "2026-01-31", cents: 105000 }],
		last: { day: "2026-02-03", cents: 103000 },
	});
	const missing = new TextDecoder()
		.decode(source)
		.split("\n")
		.filter((line) => !line.startsWith("8"))
		.join("\n");
	expect(parseStatement(bytes(missing), "checking", mapping).balance).toEqual({
		rows: 2,
		wrong: 1,
		monthEnds: [],
	});
});

test("no column of a file is read as two things, and remembered columns fill up", () => {
	const source = bytes(
		[
			"Transaction ID,Posting Date,Amount,Check Number,Reference Number,Description,Balance",
			"1,1/5/2026,100.00,,70000,Deposit,100.00",
		].join("\n"),
	);
	const columns = readColumns(source);
	const before = mappingSchema.parse({
		date: "Posting Date",
		description: "Description",
		amount: "Amount",
		checkNumber: "Check Number",
		order: "mdy",
	});
	expect(rememberedMapping(before, columns)).toEqual({
		...before,
		externalId: "Transaction ID",
		reference: "Reference Number",
		balance: "Balance",
	});
	// The same column as another field: the suggestion leaves it alone.
	const { checkNumber: _check, ...rest } = before;
	const taken = { ...rest, reference: "check number" };
	expect(rememberedMapping(taken, columns)).toMatchObject(taken);
	expect(rememberedMapping(taken, columns)).not.toHaveProperty("checkNumber");
	// A profile that reads one twice, or lacks a column here, is no start.
	const twice = { ...before, reference: "CHECK NUMBER" };
	expect(rememberedMapping(twice, columns)).toBeUndefined();
	expect(
		rememberedMapping({ ...before, status: "State" }, columns),
	).toBeUndefined();
	expect(usedTwice(before)).toBeUndefined();
	expect(() => parseStatement(source, "checking", twice)).toThrow(
		/“CHECK NUMBER” is chosen twice, as “Check number” and as “Reference number”/,
	);
	expect(otherColumns(before, { ...before, externalId: "Id" })).toBeUndefined();
	expect(otherColumns(before, { ...before, date: "Effective Date" })).toMatch(
		/“Posting Date” as “Date”/,
	);
});

test("reads a check number out of the wording, and nothing that looks like one", () => {
	expect(
		[
			"CHECK 001042",
			"Chk #1043 paid",
			"Ck. No. 1044",
			"CHECK CARD 4411",
			"Check 12/05 deposit",
			"RECHECK 88",
		].map((description) => saidCheck({ description })),
	).toEqual(["1042", "1043", "1044", undefined, undefined, undefined]);
	// An earlier version wrote it behind the description.
	expect(saidCheck({ description: "Draft · 1045", appended: "1045" })).toBe(
		"1045",
	);
});
