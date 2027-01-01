/** The start of a text for a list, cut between words and marked as cut. */
export function excerpt(text: string, length: number) {
	const all = text.replace(/\s+/g, " ").trim();
	if (all.length <= length) return all;
	// One place is for the ellipsis. A space there ends the last whole word.
	const start = all.slice(0, length);
	const space = start.lastIndexOf(" ");
	const whole =
		space > 0
			? start.slice(0, space)
			: start.slice(0, -1).replace(/[\ud800-\udbff]$/, "");
	return `${whole.replace(/[\s.,;:–—-]+$/, "")}…`;
}
