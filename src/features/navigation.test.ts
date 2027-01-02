import { expect, it } from "vitest";
import { Route as homes } from "#/routes/app.resident";
import { administratorRights } from "./access/levels";
import { type Action, actions } from "./access/permissions";
import { jumpsIn, navigationFor, placeOf, waitsAt } from "./navigation";

type Access = Parameters<typeof navigationFor>[0];
type Status = Parameters<typeof navigationFor>[1];
const menu = (
	context: Access["context"],
	held: Action[],
	{ matters = false, status = "none" as Status } = {},
) => navigationFor({ context, actions: held, matters } as Access, status);
const screens = (groups: ReturnType<typeof menu>) =>
	groups.flatMap(({ items }) => items.map(({ label }) => label));
const pages = (groups: ReturnType<typeof menu>, to: string) =>
	placeOf(groups, to)?.item.parts?.map(({ label }) => label);

it("gives each kind of person the screens that they can open", () => {
	// Somebody without a home and without an office.
	expect(screens(menu("homeowner", []))).toEqual([
		"Overview",
		"My homes",
		"Documents",
		"Meetings",
		"Forms",
	]);
	const owner = menu("homeowner", ["documents.view", "voting.cast"]);
	expect(screens(owner)).toEqual([
		"Overview",
		"My homes",
		"Documents",
		"Meetings",
		"Voting",
		"Forms",
	]);
	// None of the pages where the board works.
	expect(pages(owner, "/app/forms")).toEqual(["Open forms", "Submissions"]);
	expect(pages(owner, "/app/voting")).toEqual(["Open", "Closed"]);
	expect(pages(owner, "/app/meetings")).not.toContain("Checklist");
	expect(screens(menu("homeowner", [], { matters: true }))).toContain(
		"Matters",
	);

	const treasurer = menu("board", ["accounting.view", "accounting.post"]);
	expect(screens(treasurer)).toEqual(
		expect.arrayContaining(["Accounting", "Billing"]),
	);
	for (const hidden of ["Inbox", "Properties", "Settings", "Accounts"])
		expect(screens(treasurer)).not.toContain(hidden);
	expect(pages(treasurer, "/app/billing")).toContain("Drafts");
	expect(pages(treasurer, "/app/billing")).not.toContain("Settings");
	expect(pages(menu("board", ["accounting.view"]), "/app/billing")).toEqual([
		"Receivables",
		"Payments",
		"Deposits",
		"Cycles",
		"Processor",
		"Collections",
	]);

	const secretary = menu("board", ["properties.view", "mailbox.view"]);
	expect(secretary.map(({ title }) => title)).toContain("Inbox");
	expect(screens(secretary)).toEqual(
		expect.arrayContaining(["Properties", "Ownership"]),
	);

	// Helps with accounts, and with nothing that the association has on record.
	const helper = menu("board", [...administratorRights]);
	expect(placeOf(helper, "/app/accounts")).toBeDefined();
	for (const hidden of ["/app/access", "/app/properties", "/app/accounting"])
		expect(placeOf(helper, hidden)).toBeUndefined();

	const everything = menu("board", [...actions], {
		matters: true,
		status: "accepted" as Status,
	});
	expect(screens(everything)).toEqual(
		expect.arrayContaining(["Settings", "Offices and access", "Matters"]),
	);
	expect(screens(menu("board", [], { status: "pending" }))).toContain(
		"Accept administration",
	);
	// A count stands at a page that the menu has.
	for (const [to, page] of Object.entries(waitsAt))
		expect(
			placeOf(everything, to)?.item.parts?.map(({ search }) =>
				Object.values(search).at(0),
			),
		).toContain(page);
});

it("finds the screen of an address, also below it", () => {
	const groups = menu("board", ["properties.view", "forms.manage"]);
	for (const [path, to] of [
		["/app/properties", "/app/properties"],
		["/app/properties/HOME-K7Q42/12-maple-way", "/app/properties"],
		["/app/forms/FORM-K7Q42", "/app/forms"],
		["/app", "/app"],
	])
		expect(placeOf(groups, path)?.item.to).toBe(to);
	// Not the overview, which every address is below.
	expect(placeOf(groups, "/app/accounting/JE-K7Q42")).toBeUndefined();
	expect(groups.flatMap(jumpsIn).map(({ label }) => label)).toContain(
		"Forms · Form editor",
	);
});

it("sends administration from the homes to its own start page", () => {
	const visit = (context: Access["context"]) => {
		try {
			homes.options.beforeLoad?.({ context: { access: { context } } } as never);
		} catch (to) {
			return (to as { options: { to: string } }).options.to;
		}
	};
	expect(visit("administrator")).toBe("/app");
	expect(visit("homeowner")).toBeUndefined();
});
