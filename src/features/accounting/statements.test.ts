import { expect, test } from "vitest";
import { parseStatement, readColumns } from "./parse-statement.server";
import { suggestMapping } from "./simplefin";
import { observations } from "./simplefin-client.server";
import { mappingSchema } from "./statements";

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
		reference: "Check No.",
		debit: "Withdrawals",
		credit: "Deposits",
		order: "mdy",
	});
	const mapping = mappingSchema.parse(guess);
	const { lines } = parseStatement(source, "checking", mapping);
	expect(lines.map((line) => [line.cents, line.description])).toEqual([
		[-35000, "Landscaping · 1041"],
		[12500, "Mobile deposit"],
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
