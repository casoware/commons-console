// Adapted from the ReUI date selector. Dates are civil dates as text, and the
// quarters and years are those of the fiscal year. See THIRD-PARTY-NOTICES.md.
import { IconCalendar, IconChevronDown } from "@tabler/icons-react";
import { useId, useState } from "react";
import { type FiscalEnd, fiscalYear } from "#/features/accounting/fiscal";
import { displayDay } from "#/features/ownership/model";
import {
	type Choice,
	monthEnd,
	periodChoices,
	type Range,
} from "#/features/reports/periods";
import { cn } from "#/lib/utils";
import { Calendar } from "./calendar";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

const units = ["Days", "Months", "Quarters", "Years"] as const;
type Unit = (typeof units)[number];
const dayOf = (text: string) => new Date(`${text}T12:00:00`);
const textOf = (day: Date) =>
	`${String(day.getFullYear()).padStart(4, "0")}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
const whole = /^\d{4}-\d\d-\d\d$/;
/** The months, quarters or years that a year of the chooser offers. */
export function periodsOf(
	unit: Exclude<Unit, "Days">,
	year: number,
	fiscal: FiscalEnd,
): Choice[] {
	if (unit === "Months")
		return Array.from({ length: 12 }, (_, month) => {
			const from = `${year}-${String(month + 1).padStart(2, "0")}-01`;
			return {
				id: from,
				label: dayOf(from).toLocaleDateString("en-US", { month: "short" }),
				from,
				to: monthEnd(from),
			};
		});
	// A fiscal year is named for its last day.
	const named = (of: number) =>
		fiscalYear(
			`${of}-${String(fiscal.month).padStart(2, "0")}-${String(Math.min(fiscal.day, 28)).padStart(2, "0")}`,
			fiscal,
		);
	if (unit === "Years")
		return Array.from({ length: 12 }, (_, index) => {
			const of = year - 11 + index;
			const { startsOn, endsOn } = named(of);
			return { id: String(of), label: String(of), from: startsOn, to: endsOn };
		});
	const { startsOn, endsOn } = named(year);
	return [0, 1, 2, 3].map((index) => {
		const start = index ? nextDay(monthEnd(startsOn, index * 3 - 1)) : startsOn;
		return {
			id: `${year}-${index}`,
			label: `Q${index + 1}`,
			from: start,
			to: index === 3 ? endsOn : monthEnd(startsOn, index * 3 + 2),
		};
	});
}
const nextDay = (day: string) => {
	const next = dayOf(day);
	next.setDate(next.getDate() + 1);
	return textOf(next);
};
export const rangeLabel = ({ from, to }: Range) =>
	from === to ? displayDay(from) : `${displayDay(from)} – ${displayDay(to)}`;

/** The names of periods, as the day each of them ends on. */
const endsOf = (choices: Choice[]) =>
	choices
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
		}));

/**
 * One control for a period: a name such as this year to date, whole months,
 * quarters or fiscal years, or two days. A second choice extends the first.
 */
export function DateSelector({
	value,
	onChange,
	today,
	fiscal,
	first,
	last,
	any,
	asOf = false,
	label = asOf ? "As of" : "Period",
	className,
}: {
	value?: Range;
	onChange: (range?: Range) => void;
	today: string;
	fiscal: FiscalEnd;
	/** The first day there is something to show for. */
	first?: string;
	/** The last day that can be chosen. */
	last?: string;
	/** One day, the last one of the period. */
	asOf?: boolean;
	/** What no period is called, where a screen allows that. */
	any?: string;
	label?: string;
	className?: string;
}) {
	const [open, setOpen] = useState(false);
	const named = periodChoices(today, fiscal, first);
	const choices = asOf ? endsOf(named) : named;
	const known =
		value &&
		choices.find(
			(one) => one.to === value.to && (asOf || one.from === value.from),
		);
	const dates = value && (asOf ? displayDay(value.to) : rangeLabel(value));
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				aria-label={`${label}: ${known?.label ?? dates ?? any}`}
				title={dates}
				className={cn(
					"field inline-flex min-h-9 items-center gap-2 text-left",
					className,
				)}
			>
				<IconCalendar size={16} aria-hidden />
				{known?.label ?? dates ?? any}
				<IconChevronDown size={14} className="ml-auto" aria-hidden />
			</PopoverTrigger>
			<PopoverContent aria-label={label} className="p-0">
				<Choices
					choices={choices}
					chosen={value ? known?.id : ""}
					any={any}
					value={value}
					today={today}
					fiscal={fiscal}
					asOf={asOf}
					last={last}
					done={(range) => {
						setOpen(false);
						onChange(range);
					}}
				/>
			</PopoverContent>
		</Popover>
	);
}

function Choices({
	choices,
	chosen,
	any,
	value,
	today,
	fiscal,
	asOf,
	last,
	done,
}: {
	choices: Choice[];
	chosen?: string;
	any?: string;
	value?: Range;
	today: string;
	fiscal: FiscalEnd;
	asOf: boolean;
	last?: string;
	done: (range?: Range) => void;
}) {
	const [unit, setUnit] = useState<Unit>("Days");
	const [draft, setDraft] = useState<{ from: string; to: string }>(
		value ?? { from: "", to: "" },
	);
	// After the first of two choices, the next one extends it.
	const [started, setStarted] = useState(false);
	const [year, setYear] = useState(
		Number(fiscalYear(value?.to ?? today, fiscal).endsOn.slice(0, 4)),
	);
	const id = useId();
	const pick = ({ from, to }: Range) => {
		if (asOf) {
			const day = last && to > last ? last : to;
			// The start of the period stays, for a report that has one.
			return done({
				from: value && value.from < day ? value.from : day,
				to: day,
			});
		}
		setDraft(
			started
				? {
						from: from < draft.from ? from : draft.from,
						to: to > draft.to ? to : draft.to,
					}
				: { from, to },
		);
		setStarted(!started);
	};
	const ready =
		whole.test(draft.from) &&
		whole.test(draft.to) &&
		draft.from <= draft.to &&
		!(last && draft.to > last);
	const option = (one: { id: string; label: string }, range?: Range) => (
		<li key={one.id}>
			<button
				type="button"
				aria-pressed={chosen === one.id}
				title={range && rangeLabel(range)}
				className="w-full px-3 py-1.5 text-left whitespace-nowrap hover:bg-muted focus-visible:-outline-offset-2 aria-pressed:font-semibold aria-pressed:text-primary-ink"
				onClick={() => done(range && { from: range.from, to: range.to })}
			>
				{one.label}
			</button>
		</li>
	);
	return (
		<div className="flex max-sm:flex-col">
			<ul className="border-b py-2 max-sm:grid max-sm:grid-cols-2 sm:max-h-88 sm:overflow-y-auto sm:border-r sm:border-b-0">
				{any && option({ id: "", label: any })}
				{choices.map((one) => option(one, one))}
			</ul>
			<form
				className="flex flex-col gap-3 p-3"
				onSubmit={(event) => {
					event.preventDefault();
					if (ready) done({ from: draft.from, to: draft.to });
				}}
			>
				{/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be a flex row */}
				<div role="group" aria-label="Choose by" className="flex border-b">
					{units.map((one) => (
						<button
							key={one}
							type="button"
							aria-pressed={unit === one}
							className="-mb-px min-h-8 border-b-2 border-transparent px-2.5 aria-pressed:border-primary aria-pressed:font-semibold"
							onClick={() => {
								setUnit(one);
								setStarted(false);
							}}
						>
							{one}
						</button>
					))}
				</div>
				{unit === "Days" ? (
					<Calendar
						mode="range"
						defaultMonth={dayOf(ready ? draft.to : today)}
						selected={
							ready
								? {
										from: dayOf(asOf ? draft.to : draft.from),
										to: dayOf(draft.to),
									}
								: undefined
						}
						disabled={last ? { after: dayOf(last) } : undefined}
						onDayClick={(day) => pick({ from: textOf(day), to: textOf(day) })}
					/>
				) : (
					<div className="min-h-64 w-56 space-y-2">
						<div className="flex items-center justify-between">
							<button
								type="button"
								className="icon-button"
								aria-label="Earlier"
								onClick={() => setYear(year - (unit === "Years" ? 12 : 1))}
							>
								‹
							</button>
							<span id={id} className="font-medium tabular-nums">
								{unit === "Years" ? `${year - 11} – ${year}` : year}
							</span>
							<button
								type="button"
								className="icon-button"
								aria-label="Later"
								onClick={() => setYear(year + (unit === "Years" ? 12 : 1))}
							>
								›
							</button>
						</div>
						<ul
							aria-labelledby={id}
							className={cn(
								"grid gap-1",
								unit === "Quarters" ? "grid-cols-2" : "grid-cols-3",
							)}
						>
							{periodsOf(unit, year, fiscal).map((one) => (
								<li key={one.id}>
									<button
										type="button"
										title={rangeLabel(one)}
										aria-pressed={
											ready &&
											(asOf
												? one.to === draft.to
												: one.from >= draft.from && one.to <= draft.to)
										}
										className="min-h-9 w-full tabular-nums hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground"
										onClick={() => pick(one)}
									>
										{one.label}
									</button>
								</li>
							))}
						</ul>
					</div>
				)}
				<div className="flex flex-wrap items-center gap-1.5">
					{!asOf && (
						<>
							<input
								type="date"
								aria-label="From"
								className="field min-h-9 w-34"
								value={draft.from}
								max={last}
								onChange={(event) =>
									setDraft({ ...draft, from: event.target.value })
								}
							/>
							–
						</>
					)}
					<input
						type="date"
						aria-label={asOf ? "Day" : "To"}
						className="field min-h-9 w-34"
						value={draft.to}
						min={asOf ? undefined : draft.from}
						max={last}
						onChange={(event) =>
							setDraft(
								asOf && !(draft.from && draft.from < event.target.value)
									? { from: event.target.value, to: event.target.value }
									: { ...draft, to: event.target.value },
							)
						}
					/>
				</div>
				<button
					type="submit"
					disabled={!ready}
					className="min-h-9 bg-primary px-3 font-medium text-primary-foreground disabled:opacity-50"
				>
					Apply
				</button>
			</form>
		</div>
	);
}
