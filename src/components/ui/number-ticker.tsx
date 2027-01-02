// Adapted from Magic UI, without its animation library. See
// THIRD-PARTY-NOTICES.md.
import { useHydrated } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState } from "react";

const duration = 500;
/**
 * A headline total that counts up when its page opens. Nothing moves on the
 * first load, for people who ask for less motion, or when a value only changes.
 * Assistive technology reads the value itself.
 */
export function NumberTicker({
	value,
	format,
}: {
	value: number;
	format: (value: number) => string;
}) {
	// Before hydration the server has drawn the value already.
	const [runs] = useState(useHydrated());
	const shown = useRef<HTMLSpanElement>(null);
	const first = useRef({ value, format, runs });
	useLayoutEffect(() => {
		const { value, format, runs } = first.current;
		const at = shown.current;
		if (!runs || !at || matchMedia("(prefers-reduced-motion: reduce)").matches)
			return;
		const start = performance.now();
		let frame = 0;
		const draw = (now: number) => {
			const left = 1 - Math.min(1, Math.max(0, now - start) / duration);
			at.textContent = format(Math.round(value * (1 - left ** 3)));
			if (left) frame = requestAnimationFrame(draw);
		};
		draw(start);
		return () => {
			cancelAnimationFrame(frame);
			at.textContent = format(value);
		};
	}, []);
	return (
		<>
			<span ref={shown} aria-hidden key={value}>
				{format(value)}
			</span>
			<span className="sr-only">{format(value)}</span>
		</>
	);
}
