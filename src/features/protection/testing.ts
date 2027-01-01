// Sign-in answers wait for a beat of a quarter second, so that an account and an
// address without one take as long. A test that sends many of them would spend
// its time waiting. Pass `pace` to `handleAuth` and the clock stands still: no
// wait takes time, and `waits` says how long each answer would have been held.
import { steady } from "./guard.server";

export function stillClock() {
	const waits: number[] = [];
	const pace: typeof steady = (work) =>
		steady(
			work,
			() => 0,
			async (ms) => {
				waits.push(ms);
			},
		);
	return { pace, waits };
}
