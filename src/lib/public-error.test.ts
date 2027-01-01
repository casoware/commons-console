import { expect, it } from "vitest";
import { AccountingError } from "#/features/accounting/setup.server";
import { BillingError } from "#/features/billing/model";
import { RegisterError } from "#/features/properties/access.server";
import { SearchError } from "#/integrations/search/validation";
import { describeFault, refusalText, sendable } from "./fault.server";
import { faultOf, generic, PublicError, refused } from "./public-error";

const driver = Object.assign(
	new Error('duplicate key value violates unique constraint "person_email"'),
	{ code: "23505", constraint: "person_email", table: "person" },
);
const query = new Error(
	"Failed query: insert into person values ($1)\nparams: pat@example.test",
	{ cause: driver },
);
const faults = [
	query,
	driver,
	// Looks like a sentence and carries no code.
	new Error('relation "person" does not exist'),
	new Error("pg-boss did not create mail.deliver"),
	new TypeError("Cannot read properties of undefined (reading 'id')"),
	new Error('[{"code":"invalid_type","path":["data"]}]'),
	"select * from person",
	{ detail: "Key (email)=(pat@example.test) already exists." },
];

it("sends a refusal written for the user word for word", () => {
	for (const refusal of [
		new AccountingError("This period is closed."),
		new BillingError("Invoice changed. Refresh and review it again."),
		new RegisterError("Someone else changed this record."),
		new SearchError("invalid-query"),
		new PublicError("Sign in required"),
	])
		expect(sendable(refusal)).toMatchObject({
			message: refusal.message,
		});
	const limit = new Response(null, { status: 429 });
	expect(sendable(limit)).toBe(limit);
});

// The session plays no part: an officer and a stranger get the same text.
it("never sends the text of a fault", () => {
	for (const fault of faults) {
		expect(sendable(fault)).toMatchObject({ message: generic });
		const wrapped = sendable(refused(fault, "Accounting unavailable")) as Error;
		expect(wrapped.message).toBe("Accounting unavailable");
		expect(wrapped.cause).toBeUndefined();
	}
});

it("keeps a refusal from another part of the application", () => {
	const closed = new AccountingError("This period is closed.");
	expect(refused(closed, "Submission unavailable")).toBe(closed);
	expect(refusalText(closed, "Could not save.")).toBe(closed.message);
	expect(refusalText(query, "Could not save.")).toBe("Could not save.");
});

it("logs where a fault happened without what somebody typed", () => {
	expect(faultOf(new PublicError("Closed"))).toBeUndefined();
	expect(faultOf(refused(query, "Could not save."))).toBe(query);
	const found = describeFault(query);
	expect(found).toMatchObject([
		{ type: "Error" },
		{ code: "23505", constraint: "person_email", table: "person" },
	]);
	expect(found[0].at.length).toBeGreaterThan(0);
	expect(JSON.stringify(found)).not.toMatch(/pat@|insert into|params/);
});
