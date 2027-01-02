// The form that adds a bank statement reads its date and balance with the engine
// of the PDF viewer, and asks the person to type them when there is none. So an
// upgrade of the viewer that hides its engine would go unnoticed. It fails here.
import { createRequire } from "node:module";
import { expect, it, vi } from "vitest";
import { renderPdf } from "#/lib/pdf.server";
import { readClosing } from "./statement-text";

const viewer = "@formless63/viewer-pdf";
// What the bundler makes of the import that ends in "?worker": here the code of
// that worker in this process, at the other end of a channel.
vi.mock(`${viewer}/worker?worker`, () => ({ default: Connected }));
type Port = { start(): void; close(): void };
type Handler = { initializeFromPort(port: Port): void };
function Connected() {
	const { port1, port2 } = new MessageChannel();
	const { pdfjsWorker } = globalThis as {
		pdfjsWorker?: { WorkerMessageHandler: Handler };
	};
	if (!pdfjsWorker) throw new Error("The worker of the viewer did not load");
	pdfjsWorker.WorkerMessageHandler.initializeFromPort(port2);
	port1.start();
	port2.start();
	const terminate = () => {
		port1.close();
		port2.close();
	};
	return Object.assign(port1, { terminate });
}

it("reads a statement with the engine and the worker of the installed viewer", async () => {
	// The copy of the engine that the viewer loads when it shows a file.
	const own = createRequire(import.meta.resolve(viewer));
	await import(own.resolve("pdfjs-dist"));
	await import(`${viewer}/worker`);
	const { pdfjsLib } = globalThis as {
		pdfjsLib?: { getDocument?: unknown; PDFWorker?: { create?: unknown } };
	};
	expect(typeof pdfjsLib?.getDocument, "pdfjsLib").toBe("function");
	expect(typeof pdfjsLib?.PDFWorker?.create, "PDFWorker").toBe("function");

	const statement = await renderPdf(
		{
			title: "Checking statement",
			reference: "Sample Bank",
			issuedAt: new Date("2031-02-03T15:00:00Z"),
			sections: [
				{
					heading: "Statement period 01/01/2031 - 01/31/2031",
					body: "Ending balance on 01/31/2031 $1,234.50",
				},
			],
		},
		"America/New_York",
	);
	const { pdfText } = await import("./pdf-text");
	const text = await pdfText(new Blob([new Uint8Array(statement)]));
	expect(text).toContain("Ending balance on 01/31/2031 $1,234.50");
	expect(readClosing(text)).toMatchObject({ day: "2031-01-31", cents: 123450 });
});
