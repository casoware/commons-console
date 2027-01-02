import type { Choice, Range } from "./periods";

/** One control for the period: a name, or dates of its own. */
export function PeriodPicker({
	choices,
	value,
	asOf,
	any,
	onChange,
}: {
	choices: Choice[];
	// No period, where a page allows that.
	value?: Range;
	// The report is about one day, the last one of the period.
	asOf?: boolean;
	any?: string;
	onChange: (range?: Range) => void;
}) {
	const known =
		value &&
		choices.find(
			(one) => one.to === value.to && (asOf || one.from === value.from),
		);
	const names = asOf
		? choices
				.filter(
					(one, index) =>
						choices.findIndex((other) => other.to === one.to) === index,
				)
				.map((one) => ({
					...one,
					label:
						one.id === "ytd"
							? "Today"
							: one.id.startsWith("year-")
								? `End of ${one.label}`
								: `End of ${one.label.toLowerCase()}`,
				}))
		: choices;
	const years = names.filter((one) => one.id.startsWith("year-"));
	const option = (one: Choice) => (
		<option key={one.id} value={one.id}>
			{one.label}
		</option>
	);
	return (
		<span className="flex flex-wrap items-center gap-2">
			<select
				aria-label={asOf ? "As of" : "Period"}
				className="field min-h-9"
				value={
					value
						? (names.find((one) => one.id === known?.id)?.id ?? "custom")
						: ""
				}
				onChange={(event) => {
					const chosen = names.find((one) => one.id === event.target.value);
					if (chosen) onChange({ from: chosen.from, to: chosen.to });
					// The dates stay, and the two fields beside this change them.
					else if (event.target.value === "custom")
						onChange(value ?? { from: names[0].from, to: names[0].to });
					else onChange(undefined);
				}}
			>
				{any && <option value="">{any}</option>}
				{names
					.filter((one) => ["ytd", "last-year"].includes(one.id))
					.map(option)}
				{years.length > 0 && (
					<optgroup label="Earlier years">{years.map(option)}</optgroup>
				)}
				<optgroup label="Shorter">
					{names
						.filter(
							(one) =>
								!["ytd", "last-year"].includes(one.id) && !years.includes(one),
						)
						.map(option)}
				</optgroup>
				<option value="custom">Other dates</option>
			</select>
			{value && (
				<span className="flex items-center gap-1">
					{!asOf && (
						<>
							<input
								type="date"
								aria-label="From"
								className="field min-h-9"
								value={value.from}
								max={value.to}
								onChange={(event) =>
									event.target.value &&
									onChange({ from: event.target.value, to: value.to })
								}
							/>
							–
						</>
					)}
					<input
						type="date"
						aria-label={asOf ? "Day" : "To"}
						className="field min-h-9"
						value={value.to}
						min={asOf ? undefined : value.from}
						onChange={(event) =>
							event.target.value &&
							onChange({
								from:
									asOf && event.target.value < value.from
										? event.target.value
										: value.from,
								to: event.target.value,
							})
						}
					/>
				</span>
			)}
		</span>
	);
}
