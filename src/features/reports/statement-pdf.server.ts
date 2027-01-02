import { paperFont } from "#/lib/pdf.server";
import { cellText, emptyText, type Line, type Statement } from "./statement";

const ink = "#172432";
const quiet = "#55606e";
const rule = "#9aa4b0";
const margin = 54;
const gap = 12;

/**
 * Sets statements as a printed page: a title over the figures, rules over sums,
 * and the page and the day at the foot. Every statement starts a page.
 */
export async function statementPdf(
	statements: readonly Statement[],
	// A time as it is read at the association.
	prepared: string,
): Promise<Uint8Array> {
	if (!statements.length) throw new Error("No statements to print.");
	const { default: PDFDocument } = await import("pdfkit");
	const doc = new PDFDocument({
		autoFirstPage: false,
		bufferPages: true,
		font: "",
		info: {
			Title: `${statements[0].title}, ${statements[0].period}`,
			Author: statements[0].association,
		},
	});
	doc.registerFont("plain", await paperFont("400Regular"));
	doc.registerFont("bold", await paperFont("600SemiBold"));
	const chunks: Buffer[] = [];
	const done = new Promise<Uint8Array>((resolve, reject) => {
		doc.on("data", (chunk) => chunks.push(chunk));
		doc.on("error", reject);
		doc.on("end", () => resolve(Buffer.concat(chunks)));
	});
	drawStatements(doc, statements, prepared);
	doc.end();
	return done;
}
/** Adds the pages of these statements to a PDF with both fonts. */
export function drawStatements(
	doc: PDFKit.PDFDocument,
	statements: readonly Statement[],
	prepared: string,
) {
	// Which statement each page is of, for its foot.
	const pages: Statement[] = [];
	const start = doc.bufferedPageRange().count;

	for (const statement of statements) {
		const { columns, lines } = statement;
		const width = (text: string, strong: boolean, size: number) =>
			doc
				.font(strong ? "bold" : "plain")
				.fontSize(size)
				.widthOfString(text);
		const widths = (size: number) =>
			columns.map((column, index) => {
				const cells = lines.map((line) =>
					width(
						cellText(line.cells?.[index], column, line),
						line.kind !== "line",
						size,
					),
				);
				// A short title stays on one line, and a long one wraps.
				const head = Math.max(
					...(column.title.length > 14
						? column.title.split(" ")
						: [column.title]
					).map((word) => width(word, true, size - 0.5)),
				);
				const most = Math.max(
					head,
					cells.reduce((a, b) => Math.max(a, b), 0),
				);
				// The digits line up whether or not a parenthesis follows them.
				return (
					Math.ceil(
						column.kind === "text"
							? Math.min(most, 170)
							: most + width(")", true, size),
					) + 2
				);
			});
		// What is left for the names. Wide statements turn the page.
		const room = (landscape: boolean, size: number) =>
			(landscape ? 792 : 612) -
			margin * 2 -
			widths(size).reduce((sum, one) => sum + one + gap, 0);
		const [landscape, size] =
			room(false, 9.5) >= 170
				? [false, 9.5]
				: room(true, 9.5) >= 170
					? [true, 9.5]
					: room(true, 8) >= 130
						? [true, 8]
						: [true, 6.5];
		const column = widths(size);
		const label = Math.max(room(landscape, size), 90);
		const right = (landscape ? 792 : 612) - margin;
		const left = (index: number) =>
			right -
			column.slice(index).reduce((sum, one) => sum + one, 0) -
			gap * (column.length - index - 1);
		const bottom = (landscape ? 612 : 792) - margin - 16;
		let y = 0;

		const strokeOver = (at: number, twice = false) => {
			doc.lineWidth(0.6).strokeColor(ink);
			for (const [index, { kind }] of columns.entries())
				if (kind === "amount")
					for (const offset of twice ? [0, 2] : [0])
						doc
							.moveTo(left(index), at + offset)
							.lineTo(left(index) + column[index], at + offset)
							.stroke();
		};
		const heads = () => {
			doc
				.font("bold")
				.fontSize(size - 0.5)
				.fillColor(quiet);
			const heights = columns.map(({ title }, index) =>
				doc.heightOfString(title, { width: column[index] + 1 }),
			);
			const height = Math.max(size + 4, ...heights);
			doc.text(statement.about, margin, y + height - size - 4, {
				width: label,
				lineBreak: false,
			});
			for (const [index, { title, kind }] of columns.entries())
				doc.text(title, left(index), y + height - heights[index], {
					width: column[index] + 1,
					align: kind === "text" ? "left" : "right",
				});
			y += height + 3;
			doc
				.lineWidth(0.6)
				.strokeColor(rule)
				.moveTo(margin, y)
				.lineTo(right, y)
				.stroke();
			y += 5;
		};
		const page = (first: boolean) => {
			doc.addPage({
				size: "LETTER",
				layout: landscape ? "landscape" : "portrait",
				margin: 0,
			});
			pages.push(statement);
			y = margin;
			if (first) {
				const centre = (
					text: string,
					font: string,
					points: number,
					colour = ink,
				) => {
					doc.font(font).fontSize(points).fillColor(colour);
					const options = {
						width: right - margin,
						align: "center" as const,
					};
					const height = doc.heightOfString(text, options);
					doc.text(text, margin, y, options);
					y += height + 1;
				};
				if (statement.association) centre(statement.association, "plain", 12);
				centre(statement.title, "bold", 16);
				centre(statement.period, "plain", 11);
				centre(statement.basis, "plain", 8.5, quiet);
				y += 16;
			}
			heads();
		};
		const heightOf = (line: Line) => {
			const strong = line.kind !== "line";
			doc.font(strong ? "bold" : "plain").fontSize(size);
			return Math.max(
				doc.heightOfString(line.label || " ", {
					width: label - (line.level ?? 0) * 12,
				}),
				...columns.map((one, index) =>
					one.kind === "text" && line.cells?.[index]
						? doc.heightOfString(cellText(line.cells[index], one, line), {
								width: column[index] + 1,
							})
						: 0,
				),
			);
		};
		const before = { section: 9, line: 1.5, subtotal: 3, total: 4 };
		const after = { section: 1, line: 1.5, subtotal: 3, total: 7 };

		page(true);
		for (const [index, line] of lines.entries()) {
			const height = heightOf(line);
			const space = before[line.kind] + height + after[line.kind];
			// A heading stays with the line below it, and a sum with the one above.
			const next = lines[index + 1];
			const room = (one?: Line) => (one ? heightOf(one) + before[one.kind] : 0);
			const follows =
				line.kind === "section"
					? room(next) +
						(lines[index + 2]?.kind === "line" ? 0 : room(lines[index + 2]))
					: next && next.kind !== "line"
						? room(next)
						: 0;
			if (y + space + (next?.kind === "section" ? 0 : follows) > bottom)
				page(false);
			y += before[line.kind];
			if (line.kind === "subtotal" || line.kind === "total") strokeOver(y - 1);
			doc
				.font(line.kind === "line" ? "plain" : "bold")
				.fontSize(size)
				.fillColor(ink)
				.text(line.label, margin + (line.level ?? 0) * 12, y, {
					width: label - (line.level ?? 0) * 12,
				});
			for (const [at, one] of columns.entries()) {
				const text = cellText(line.cells?.[at], one, line);
				if (!text) continue;
				const hang =
					one.kind === "text" || text.endsWith(")")
						? 0
						: doc.widthOfString(")");
				doc.text(text, left(at) - hang, y, {
					width: column[at] + 1,
					align: one.kind === "text" ? "left" : "right",
				});
			}
			y += height;
			if (line.kind === "total") strokeOver(y + 1.5, true);
			y += after[line.kind];
		}
		if (!lines.length) {
			doc
				.font("plain")
				.fontSize(size)
				.fillColor(quiet)
				.text(emptyText(statement), margin, y);
			y += size + 6;
		}
		doc.font("plain").fontSize(8.5).fillColor(quiet);
		y += 8;
		for (const note of statement.notes) {
			const height = doc.heightOfString(note, { width: right - margin });
			if (y + height > bottom) {
				page(false);
				doc.font("plain").fontSize(8.5).fillColor(quiet);
			}
			doc.text(note, margin, y, { width: right - margin });
			y += height + 2;
		}
	}
	for (const [index, statement] of pages.entries()) {
		doc.switchToPage(start + index);
		const { width, height } = doc.page;
		doc
			.lineWidth(0.4)
			.strokeColor(rule)
			.moveTo(margin, height - margin)
			.lineTo(width - margin, height - margin)
			.stroke()
			.font("plain")
			.fontSize(8)
			.fillColor(quiet);
		const third = (width - margin * 2) / 3;
		for (const [at, text] of [
			statement.footer,
			`Prepared ${prepared}`,
			`Page ${index + 1} of ${pages.length}`,
		].entries())
			doc.text(text, margin + third * at, height - margin + 6, {
				width: third,
				align: (["left", "center", "right"] as const)[at],
				height: 12,
				ellipsis: true,
			});
	}
}
