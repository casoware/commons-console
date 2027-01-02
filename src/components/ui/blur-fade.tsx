// Adapted from Magic UI, without its animation library. See
// THIRD-PARTY-NOTICES.md.
import { type ComponentProps, useLayoutEffect, useRef } from "react";

/**
 * Comes into focus once, when it scrolls into view. What is in view when the
 * page opens is never hidden, and neither is anything without scripts, in print
 * or for people who ask for less motion.
 */
export function BlurFade(props: ComponentProps<"div">) {
	const box = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const at = box.current;
		if (!at || !matchMedia("(prefers-reduced-motion: no-preference)").matches)
			return;
		if (at.getBoundingClientRect().top < innerHeight) return;
		at.dataset.fade = "out";
		const seen = new IntersectionObserver(
			([entry]) => {
				if (!entry.isIntersecting) return;
				at.dataset.fade = "in";
				seen.disconnect();
			},
			{ rootMargin: "0px 0px -40px" },
		);
		seen.observe(at);
		return () => {
			seen.disconnect();
			delete at.dataset.fade;
		};
	}, []);
	return <div ref={box} {...props} />;
}
