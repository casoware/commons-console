/**
 * How one figure went, in the size of a word. The text beside it says what the
 * figure is now, and `label` says the rest for people who do not see the line.
 */
export function Spark({
	values,
	label,
	className = "h-6 w-28",
}: {
	values: readonly number[];
	label: string;
	className?: string;
}) {
	if (values.length < 2) return null;
	const top = Math.max(0, ...values);
	const bottom = Math.min(0, ...values);
	const at = (value: number, index: number) =>
		`${(index / (values.length - 1)) * 100},${22 - ((value - bottom) / (top - bottom || 1)) * 20}`;
	return (
		<svg
			role="img"
			aria-label={label}
			viewBox="0 0 100 24"
			preserveAspectRatio="none"
			className={`inline-block text-chart-1 ${className}`}
		>
			<title>{label}</title>
			<polyline
				points={values.map(at).join(" ")}
				fill="none"
				stroke="currentColor"
				strokeWidth={2}
				strokeLinejoin="round"
				vectorEffect="non-scaling-stroke"
			/>
		</svg>
	);
}
