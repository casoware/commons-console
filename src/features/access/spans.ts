export type Span = { startsAt: Date; endsAt: Date | null };
const last = (span: Span) => span.endsAt?.getTime() ?? Number.POSITIVE_INFINITY;
const inOrder = (held: readonly Span[]) =>
	[...held].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());

// The part of a period that the grants already recorded leave open. New grants
// fill only that part, so two live grants never cover the same time.
export function open(held: readonly Span[], wanted: Span, now: Date): Span[] {
	const found: Span[] = [];
	let at = wanted.startsAt.getTime();
	const end = last(wanted);
	const add = (until: number) => {
		// What is over gives nobody anything.
		if (until > at && until > now.getTime())
			found.push({
				startsAt: new Date(at),
				endsAt: Number.isFinite(until) ? new Date(until) : null,
			});
	};
	for (const span of inOrder(held)) {
		if (last(span) <= at) continue;
		const from = span.startsAt.getTime();
		if (from >= end) break;
		add(from);
		at = Math.max(at, last(span));
		if (at >= end) return found;
	}
	add(end);
	return found;
}
// Until when a right held at a moment goes on without a break. Undefined if it
// is not held then, and null if it has no end.
export function heldUntil(held: readonly Span[], at: Date) {
	let until = at.getTime();
	for (const span of inOrder(held))
		if (span.startsAt.getTime() <= until && last(span) > until)
			until = last(span);
	if (until === at.getTime()) return undefined;
	return Number.isFinite(until) ? new Date(until) : null;
}
