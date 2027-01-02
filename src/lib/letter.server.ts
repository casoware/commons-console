import { paperFont } from "./pdf.server";

/** A heading, a text and rows of a date, what it is and an amount. */
export type Block = { heading?: string; text?: string; rows?: string[][] };
/** A letter on US Letter paper that folds in three into a window envelope. */
export type Letter = {
	// The sender, then the address that shows in the window.
	from: string[];
	to: string[];
	title: string;
	facts: string[];
	blocks: Block[];
};
// Where the address shows through the window of a No. 10 envelope however the
// folded sheet lies in it, in points from the corner of the page.
export const windowAt = { left: 72, top: 180 };
export const ink = "#172432",
	strong = "#164438";
const quiet = "#354861";
const margin = 54,
	right = 612 - margin,
	bottom = 792 - 60,
	// The first fold. What is above it can show in the window.
	body = 278;

/** An empty PDF with the fonts of the application, and its bytes once it ends. */
export async function openPaper(title: string) {
	const [plain, bold] = await Promise.all([
		paperFont("400Regular"),
		paperFont("600SemiBold"),
	]);
	const { default: PDFDocument } = await import("pdfkit");
	const doc = new PDFDocument({
		size: "LETTER",
		margins: { top: margin, left: margin, right: margin, bottom: 40 },
		autoFirstPage: false,
		bufferPages: true,
		font: "",
		info: { Title: title },
	});
	const chunks: Buffer[] = [];
	const done = new Promise<Uint8Array>((resolve, reject) => {
		doc.on("data", (chunk) => chunks.push(chunk));
		doc.on("error", reject);
		doc.on("end", () => resolve(Buffer.concat(chunks)));
	});
	doc.registerFont("plain", plain).registerFont("bold", bold);
	return {
		doc,
		end() {
			doc.end();
			return done;
		},
	};
}
type Doc = Awaited<ReturnType<typeof openPaper>>["doc"];

/** One letter on pages of its own, with the address where the envelope shows it. */
export function drawLetter(doc: Doc, letter: Letter, at = windowAt) {
	const room = (height: number) => {
		if (doc.y + height > bottom) doc.addPage();
	};
	doc.addPage();
	const first = doc.bufferedPageRange().count - 1;
	const [name, ...address] = letter.from;
	doc.fillColor(strong).font("bold").fontSize(12).text(name, margin, 40, {
		width: 260,
	});
	doc.fillColor(quiet).font("plain").fontSize(9);
	// Kept above the window.
	doc.text(address.join("\n"), { width: 260, height: 62, lineGap: 1 });
	doc
		.fillColor(strong)
		.font("bold")
		.fontSize(18)
		.text(letter.title, 330, 38, { width: right - 330, align: "right" });
	doc.fillColor(quiet).font("plain").fontSize(9.5);
	for (const fact of letter.facts)
		doc.text(fact, { width: right - 330, align: "right", lineGap: 1 });
	doc
		.fillColor(ink)
		.fontSize(10.5)
		.text(letter.to.join("\n"), at.left, at.top, {
			width: 270,
			height: 68,
			lineGap: 0,
		});
	doc.x = margin;
	doc.y = body;
	for (const { heading, text, rows } of letter.blocks) {
		room(heading && rows ? 60 : 30);
		if (heading)
			doc
				.fillColor(strong)
				.font("bold")
				.fontSize(12)
				.text(heading, margin, doc.y, { width: right - margin })
				.moveDown(0.3);
		doc.fillColor(ink).font("plain").fontSize(10);
		if (text)
			doc.text(text, margin, doc.y, { width: right - margin, lineGap: 2 });
		for (const [n, [first, middle, last]] of (rows ?? []).entries()) {
			const total = n === (rows?.length ?? 0) - 1 && !first;
			doc.font(total ? "bold" : "plain");
			const height = doc.heightOfString(middle, { width: 300 }) + 5;
			room(height);
			const { y } = doc;
			doc
				.moveTo(margin, y)
				.lineTo(right, y)
				.lineWidth(0.5)
				.strokeColor("#c9d3dd")
				.stroke();
			doc.text(first, margin, y + 2, { width: 110 });
			doc.text(middle, margin + 114, y + 2, { width: 300 });
			doc.text(last, right - 86, y + 2, { width: 86, align: "right" });
			doc.y = y + height;
		}
		doc.y += 10;
	}
	const pages = doc.bufferedPageRange().count - first;
	for (let page = 0; pages > 1 && page < pages; page++) {
		doc.switchToPage(first + page);
		doc
			.fillColor(quiet)
			.font("plain")
			.fontSize(8.5)
			.text(`Page ${page + 1} of ${pages}`, margin, 740, {
				width: right - margin,
				align: "right",
				lineBreak: false,
			});
	}
	doc.switchToPage(first + pages - 1);
}

/** One PDF with every letter in the given order, each on a page of its own. */
export async function renderLetters(
	letters: readonly Letter[],
): Promise<Uint8Array> {
	if (!letters.length) throw new Error("No letters to print.");
	const { doc, end } = await openPaper(letters[0].title);
	for (const letter of letters) drawLetter(doc, letter);
	return end();
}
