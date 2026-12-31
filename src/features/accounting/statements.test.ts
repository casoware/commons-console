import { expect, test } from "vitest";
import { parseStatement } from "./parse-statement.server";
import { observations } from "./simplefin-client.server";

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
		id: "opaque",
		name: "Savings",
		currency: "USD",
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
	expect(observations(sample, "America/New_York")[0]).toMatchObject({
		occurredOn: "2024-01-31",
		cents: -1,
		pending: true,
	});
});
