// Reads the text of a PDF in the browser, with the engine of the viewer that
// shows it. The viewer does not hand its engine out, but the engine makes itself
// known to the page when it loads. So this works once the viewer shows a file,
// and otherwise the person types what the file says.
import Worker from "@formless63/viewer-pdf/worker?worker";

type Engine = {
	getDocument: (from: { data: Uint8Array; worker: unknown }) => {
		promise: Promise<{
			numPages: number;
			getPage: (number: number) => Promise<{
				getTextContent: () => Promise<{ items: { str?: string }[] }>;
			}>;
		}>;
	};
	PDFWorker: {
		create: (from: { port: InstanceType<typeof Worker> }) => unknown;
	};
};

/** The text of the first pages. Nothing when the file holds only pictures. */
export async function pdfText(file: Blob, most = 3) {
	const engine = (globalThis as { pdfjsLib?: Engine }).pdfjsLib;
	if (!engine) return "";
	// A worker of its own, so that the viewer keeps the one it has.
	const worker = new Worker();
	try {
		const document = await engine.getDocument({
			data: new Uint8Array(await file.arrayBuffer()),
			worker: engine.PDFWorker.create({ port: worker }),
		}).promise;
		const pages: string[] = [];
		for (let at = 1; at <= Math.min(most, document.numPages); at++) {
			const { items } = await (await document.getPage(at)).getTextContent();
			pages.push(items.map((item) => item.str ?? "").join(" "));
		}
		return pages.join("\n");
	} finally {
		worker.terminate();
	}
}
