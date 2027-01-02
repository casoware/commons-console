import { useState } from "react";
import { Hint } from "#/components/hint";
import { PageHeader } from "#/components/section";
import { useSetupSave } from "./chart-view";
import { startMonth } from "./fiscal";
import { Figures, FormDialog, text } from "./parts";
import { Rows } from "./rows";
import { button, input } from "./style";
import type { PageProps } from "./workspace";

const months = Array.from({ length: 12 }, (_, month) =>
	new Date(Date.UTC(2001, month)).toLocaleString("en-US", {
		month: "long",
		timeZone: "UTC",
	}),
);
/** The start of the fiscal year, and the years the application added. */
export function FiscalYears({ setup, figures, open }: PageProps) {
	const [editing, setEditing] = useState(false);
	const save = useSetupSave();
	const { month, day, editable } = setup.settings;
	const start = startMonth({ month, day });
	const first = start
		? `${months[start - 1]} 1`
		: `the day after ${months[month - 1]} ${day}`;
	return (
		<>
			<PageHeader>
				{editable && (
					<button
						type="button"
						className={button}
						onClick={() => setEditing(true)}
					>
						Change the start
					</button>
				)}
			</PageHeader>
			<Figures
				items={[
					{
						label: "The fiscal year starts on",
						value: first,
					},
				]}
			/>
			<Rows
				label="Fiscal years"
				rows={setup.periods}
				id={(row) => row.id}
				empty="The first year is added when the application starts."
				columns={[
					{
						title: "Year ending",
						value: (row) => row.yearEnd,
						hint: "Years are added by themselves: the next one two months before it starts, earlier ones when an opening balance or an import needs them.",
					},
					{
						title: "Dates",
						value: (row) => row.startsOn,
						show: (row) => `${row.startsOn} – ${row.endsOn}`,
						grows: true,
					},
					{
						title: "State",
						value: (row) => (row.locked ? "Closed" : "Open"),
						show: (row) =>
							row.locked ? (
								"Closed"
							) : row.startsOn > figures.today ? (
								"Not started"
							) : row.endsOn < figures.today ? (
								<button
									type="button"
									className="whitespace-nowrap underline"
									onClick={() => open("close")}
								>
									Over, not closed
								</button>
							) : (
								"Current"
							),
					},
				]}
			/>
			{editing && (
				<FormDialog
					title="Start of the fiscal year"
					submit="Save"
					close={() => setEditing(false)}
					save={(fields) =>
						save({
							operation: "fiscal",
							startMonth: Number(text(fields, "start")),
						})
					}
				>
					<label className="block">
						First month
						<Hint>
							Years with entries stay as they are. The next year that starts is
							shorter, so that the one after it starts in this month.
						</Hint>
						<select name="start" className={input} defaultValue={start ?? 1}>
							{months.map((name, index) => (
								<option key={name} value={index + 1}>
									{name}
								</option>
							))}
						</select>
					</label>
				</FormDialog>
			)}
		</>
	);
}
