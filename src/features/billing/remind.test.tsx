// @ts-expect-error: it comes without types
import { JSDOM } from "jsdom";
import { act } from "react";
import { afterAll, expect, test, vi } from "vitest";
import type { Reminded } from "../payments/model";

const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost" });
const page = {
	window: dom.window,
	document: dom.window.document,
	HTMLElement: dom.window.HTMLElement,
	FormData: dom.window.FormData,
	MutationObserver: dom.window.MutationObserver,
	IS_REACT_ACT_ENVIRONMENT: true,
};
const before = Object.fromEntries(
	Object.keys(page).map((key) => [key, Reflect.get(globalThis, key)]),
);
Object.assign(globalThis, page);
// Other tests run in the same process, without a page.
afterAll(() => {
	for (const [key, value] of Object.entries(before))
		if (value === undefined) Reflect.deleteProperty(globalThis, key);
		else Reflect.set(globalThis, key, value);
});
// Not in this DOM yet.
dom.window.HTMLDialogElement.prototype.showModal = function () {
	this.open = true;
};
dom.window.HTMLDialogElement.prototype.close = function () {
	this.open = false;
};
const saveCollections = vi.fn(async (_: { data: unknown }) => ({
	result: "1 recorded or accepted",
	error: null,
}));
vi.mock("../payments/payments.functions", () => ({ saveCollections }));
vi.mock("./billing.functions", () => ({ saveBilling: vi.fn() }));
vi.mock("../outbound/limited", () => ({ HeldNotice: () => null }));

const reminded = (hours: number): Reminded => ({
	at: new Date(Date.now() - hours * 3600000),
	on: null,
	method: "email",
	held: false,
});
const rows = [
	{ id: crypto.randomUUID(), reminded: reminded(0.1) },
	{ id: crypto.randomUUID(), reminded: reminded(72) },
	{ id: crypto.randomUUID(), reminded: null },
].map((row, n) => ({ ...row, number: `MH-${n}`, remaining: 100 }));

test("a reminder asks for the chosen invoices once, without those reminded today or yesterday unless somebody says so", async () => {
	const { createRoot } = await import("react-dom/client");
	const { QueryClient, QueryClientProvider } = await import(
		"@tanstack/react-query"
	);
	const { Remind } = await import("./remind");
	const all = rows.map((row) => row.id);
	for (const again of [false, true]) {
		saveCollections.mockClear();
		const close = vi.fn();
		const at = document.createElement("div");
		document.body.replaceChildren(at);
		const shown = createRoot(at);
		await act(async () =>
			shown.render(
				<QueryClientProvider client={new QueryClient()}>
					<Remind
						method="email"
						rows={rows}
						today={new Date().toLocaleDateString("en-CA")}
						close={close}
						done={() => {}}
					/>
				</QueryClientProvider>,
			),
		);
		if (again)
			await act(async () =>
				at.querySelector<HTMLInputElement>("input[type=checkbox]")?.click(),
			);
		await act(async () => {
			at.querySelector<HTMLButtonElement>("button[type=submit]")?.click();
			await new Promise((done) => setTimeout(done, 20));
		});
		expect(saveCollections.mock.calls).toEqual([
			[
				{
					data: {
						action: "follow",
						ids: again ? all : all.slice(1),
						method: "email",
						sentOn: undefined,
					},
				},
			],
		]);
		expect(close).toHaveBeenCalledTimes(1);
		await act(async () => shown.unmount());
		// The focus goes back a moment later.
		await new Promise((done) => setTimeout(done, 5));
	}
});
