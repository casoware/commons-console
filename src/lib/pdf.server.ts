import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

interface Paper {
	logo?: Buffer;
	title: string;
	reference: string;
	issuedAt: Date;
	sections: readonly { heading: string; body: string }[];
}

let cached: Promise<Buffer> | undefined;
async function loadFont() {
	// Vite and standalone Node workers resolve the same installed font file.
	return readFile(
		createRequire(import.meta.url).resolve(
			"@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf",
		),
	);
}

// All contents are literal text. No HTML, external URLs or user file paths.
export async function renderPdf(paper: Paper): Promise<Uint8Array> {
	return renderPdfPack([paper]);
}
export async function renderPdfPack(
	papers: readonly Paper[],
): Promise<Uint8Array> {
	if (!papers.length) throw new Error("No documents to print.");
	cached ??= loadFont();
	const font = await cached;
	const { default: PDFDocument } = await import("pdfkit");
	const doc = new PDFDocument({
		size: "LETTER",
		margin: 50,
		bufferPages: true,
		font: "",
		info: { Title: papers[0].title, CreationDate: papers[0].issuedAt },
	});
	const chunks: Buffer[] = [];
	const done = new Promise<Uint8Array>((resolve, reject) => {
		doc.on("data", (chunk) => chunks.push(chunk));
		doc.on("error", reject);
		doc.on("end", () => resolve(Buffer.concat(chunks)));
	});
	for (const [
		index,
		{ title, reference, issuedAt, sections, logo },
	] of papers.entries()) {
		if (index) doc.addPage();
		if (logo) {
			// An internal data URI lets PDFKit reuse one image across the mailing pack.
			doc.image(`data:image/png;base64,${logo.toString("base64")}`, 50, 50, {
				fit: [100, 44],
			});
			doc.y = 102;
		}
		doc.font(font).fillColor("#164438").fontSize(22).text(title);
		doc
			.fillColor("#354861")
			.fontSize(10)
			.text(reference)
			.text(issuedAt.toISOString())
			.moveDown();
		for (const section of sections) {
			if (doc.y > doc.page.height - 115) doc.addPage();
			doc.fillColor("#164438").fontSize(13).text(section.heading);
			doc
				.fillColor("#172432")
				.fontSize(10.5)
				.text(section.body, { lineGap: 2 })
				.moveDown();
		}
	}
	const range = doc.bufferedPageRange();
	for (let page = 0; page < range.count; page++) {
		doc.switchToPage(page);
		doc
			.fillColor("#354861")
			.fontSize(9)
			.text(`${page + 1} / ${range.count}`, 50, doc.page.height - 34, {
				lineBreak: false,
			});
	}
	doc.end();
	return done;
}
