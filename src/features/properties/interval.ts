// The time a relationship covers. The end is the first day it no longer holds,
// so the next owner begins on that day. A blank start is unknown and lies
// before every date.
export type Interval = { startsOn: string | null; endsOn: string | null };
export const start = (row: Interval) => row.startsOn ?? "";
// Somebody who bought and sold on one day has the same day twice.
export const oneDay = (row: Interval) =>
	!!row.startsOn && row.startsOn === row.endsOn;
const outlasts = (a: Interval, b: Interval) =>
	!a.endsOn || a.endsOn > start(b) || (oneDay(a) && a.endsOn === start(b));
export const overlaps = (a: Interval, b: Interval) =>
	outlasts(a, b) && outlasts(b, a);
// Only a title can pass through somebody in one day.
export const inOrder = (row: Interval & { role: string | null }) =>
	!row.endsOn ||
	row.endsOn > start(row) ||
	(row.role === "owner" && oneDay(row));
