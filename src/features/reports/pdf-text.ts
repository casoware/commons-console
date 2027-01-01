// Reads the text of a PDF in the browser, with the engine that shows it.
import Worker from "@formless63/viewer-pdf/worker?worker";

/** The text of the first pages. Nothing when the file holds only pictures. */
export async function pdfText(file: Blob, most = 3) {
	const pdfjs = await import("pdfjs-dist");
	// A worker of its own, so that the viewer keeps the one it has.
	const worker = new Worker();
	try {
		const document = await pdfjs.getDocument({
			data: new Uint8Array(await file.arrayBuffer()),
			worker: pdfjs.PDFWorker.create({ port: worker }),
		}).promise;
		const pages: string[] = [];
		for (let at = 1; at <= Math.min(most, document.numPages); at++) {
			const { items } = await (await document.getPage(at)).getTextContent();
			pages.push(
				items.map((item) => ("str" in item ? item.str : "")).join(" "),
			);
		}
		return pages.join("\n");
	} finally {
		worker.terminate();
	}
}
