// What a mailing looks like on paper. Nothing is printed up to the edge.
import {
	drawLetter,
	type Letter,
	openPaper,
	windowAt,
} from "#/lib/letter.server";
import type { Statement } from "../reports/statement";
import { drawStatements } from "../reports/statement-pdf.server";
import { addressBox, type CardSize, cardSizes, type Place } from "./mailings";

const ink = "#172432",
	strong = "#164438",
	quiet = "#354861";
const edge = 22;
const points = (place: Place) => ({
	left: place.left * 72,
	top: place.top * 72,
});
export type Card = {
	association: string;
	title: string;
	// The day, the time and the place.
	facts: string[];
	text: string;
	from: string[];
};

/**
 * A card for each address: the front, and behind it the back, to print on both
 * sides in the order of the file.
 */
export async function renderCards(
	card: Card,
	to: readonly string[][],
	size: CardSize,
	place: Place,
) {
	if (!to.length) throw new Error("No cards to print.");
	const { width, height } = cardSizes[size];
	const { doc, end } = await openPaper(card.title);
	const sheet = { size: [width, height] as [number, number], margin: 0 };
	const room = width - edge * 2;
	// The larger card has the larger print.
	const large = size === "9x6" ? 1.35 : 1;
	const lines = (scale: number) =>
		[
			["bold", 11, strong, card.association, 8],
			["bold", 19, ink, card.title, 8],
			...card.facts.map(
				(fact, index) =>
					[
						"bold",
						12,
						ink,
						fact,
						index + 1 < card.facts.length ? 2 : 9,
					] as const,
			),
			["plain", 10.5, quiet, card.text, 0],
		].flatMap(([font, points, colour, text, after]) =>
			text
				? [
						{
							font: String(font),
							points: Number(points) * large * scale,
							colour: String(colour),
							text: String(text),
							after: Number(after) * scale,
						},
					]
				: [],
		);
	const heightOf = (scale: number) =>
		lines(scale).reduce(
			(sum, line) =>
				sum +
				doc
					.font(line.font)
					.fontSize(line.points)
					.heightOfString(line.text, { width: room, lineGap: 1 }) +
				line.after,
			0,
		);
	for (const address of to) {
		doc.addPage(sheet);
		// A long title or text gets smaller print before it runs off the card.
		let scale = 1;
		while (scale > 0.55 && heightOf(scale) > height - edge * 2) scale -= 0.05;
		let y = Math.max(edge, (height - heightOf(scale)) / 2);
		for (const line of lines(scale)) {
			const left = height - edge - y;
			if (left < line.points) break;
			doc.font(line.font).fontSize(line.points).fillColor(line.colour);
			doc.text(line.text, edge, y, {
				width: room,
				align: "center",
				lineGap: 1,
				height: left,
				ellipsis: true,
			});
			y = doc.y + line.after;
		}
		doc.addPage(sheet);
		const [name, ...rest] = card.from;
		doc
			.fillColor(ink)
			.font("bold")
			.fontSize(9)
			.text(name, edge, edge, {
				width: width * 0.5,
				height: 24,
				ellipsis: true,
			});
		doc.font("plain").text(rest.join("\n"), {
			width: width * 0.5,
			height: 1.4 * 72 - doc.y - 4,
		});
		const at = points(place);
		const box = {
			width: addressBox.width * 72,
			height: addressBox.height * 72,
		};
		let print = 11.5;
		const written = address.join("\n");
		while (
			print > 7 &&
			doc.fontSize(print).heightOfString(written, { width: box.width }) >
				box.height
		)
			print -= 0.5;
		doc.fontSize(print).text(written, at.left, at.top, box);
	}
	return end();
}

/** The letters of a mailing, each with the statements behind it. */
export async function renderEnclosed(
	letters: readonly Letter[],
	statements: readonly Statement[],
	prepared: string,
	{ place, duplex = false }: { place?: Place; duplex?: boolean } = {},
) {
	if (!letters.length) throw new Error("No letters to print.");
	const { doc, end } = await openPaper(letters[0].title);
	for (const [index, letter] of letters.entries()) {
		const before = doc.bufferedPageRange().count;
		// The next address is never on the back of somebody else's letter.
		if (duplex && index && before % 2) doc.addPage();
		drawLetter(doc, letter, place ? points(place) : windowAt);
		if (statements.length) drawStatements(doc, statements, prepared);
	}
	return end();
}
