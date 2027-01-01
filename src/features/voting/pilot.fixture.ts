// An invented election for rehearsing a count outside the application. Every
// name, address and ballot is made up. Three seats, cumulative voting: one home
// has three votes to spread among four nominees.
import { answerSheet, type Question } from "./model";

export const pilot = {
	association: "Maple Hollow Homeowners Association",
	question: {
		title: "Election of three directors",
		description: "Elect three directors for the coming year.",
		kind: "election",
		seats: 3,
		limit: 4,
		cumulative: true,
		options: [
			{
				name: "Ann Alder",
				biography: "Kept the invented garden club's books.",
			},
			{ name: "Ben Birch", biography: "Repairs the invented playground." },
			{ name: "Cora Cedar", biography: "Edits the invented newsletter." },
			{ name: "Dan Dogwood", biography: "New to the invented street." },
		],
	} satisfies Question,
	homes: Array.from({ length: 12 }, (_, i) => `${i + 1} Maple Hollow Road`),
	// How many homes get an online credential. The rest get paper.
	online: 7,
	// The votes each ballot gives the nominees, in the order they came out of the
	// box. Nothing says which home cast which: the application never learns it,
	// and neither does this file. One paper ballot has four votes and is spoiled.
	onlineBallots: [
		[3, 0, 0, 0],
		[1, 1, 1, 0],
		[0, 3, 0, 0],
		[1, 2, 0, 0],
		[0, 0, 2, 1],
		[0, 0, 0, 0],
	],
	paperBallots: [
		[2, 1, 0, 0],
		[0, 0, 3, 0],
		[1, 1, 1, 1],
		[0, 1, 0, 2],
	],
};
// What the separate server publishes for the online ballots: one total for
// each answer of the sheet, and the ballots that were left blank.
export function onlineResult() {
	const sheet = answerSheet(pilot.question);
	const rows = sheet.answers.map(() => 0);
	for (const ballot of pilot.onlineBallots)
		for (const [i, votes] of ballot.entries())
			for (let copy = 0; copy < votes; copy++)
				rows[i * pilot.question.seats + copy]++;
	return rows;
}
// What the tellers write on the one certificate for both channels together.
export function certificateFigures() {
	const sheet = answerSheet(pilot.question);
	const counts = (ballot: number[]) => ballot.reduce((a, b) => a + b, 0);
	const good = pilot.paperBallots.filter(
		(b) => counts(b) <= pilot.question.seats,
	);
	const ballots = [...pilot.onlineBallots, ...good];
	return {
		totals: sheet
			.totals(onlineResult())
			.map((votes, i) => votes + good.reduce((all, b) => all + b[i], 0)),
		issued: pilot.homes.length,
		returned: pilot.onlineBallots.length + pilot.paperBallots.length,
		spoiled: pilot.paperBallots.length - good.length,
		abstained: ballots.filter((b) => counts(b) === 0).length,
	};
}
