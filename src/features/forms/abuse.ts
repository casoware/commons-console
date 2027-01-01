// Why a submission waits for a person, in the words a reviewer reads.
export const doubts = {
	trap: "A field that people cannot see was filled in",
	speed: "It arrived faster than a person can fill in the form",
	links: "The answers hold many web addresses",
};
export type Doubt = keyof typeof doubts;
// Nobody reads a form, types an email address and presses the button sooner.
export const leastSeconds = 3;
const mostLinks = 3;
/** Doubtful submissions of one form that may wait at the same time. */
export const mostWaiting = 100;
/** Days a doubtful submission waits before it is removed. */
export const keepDays = 30;

export function doubtful(sent: {
	trap: boolean;
	seconds: number;
	answers: { value: string }[];
}): Doubt[] {
	const links = sent.answers
		.map(
			({ value }) => value.match(/\bhttps?:\/\/|\bwww\.|<a\s/gi)?.length ?? 0,
		)
		.reduce((sum, count) => sum + count, 0);
	return [
		...(sent.trap ? (["trap"] as const) : []),
		...(sent.seconds < leastSeconds ? (["speed"] as const) : []),
		...(links > mostLinks ? (["links"] as const) : []),
	];
}
