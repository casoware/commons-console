import { useEffect, useId, useState } from "react";
import {
	Area,
	AreaChart,
	Bar,
	BarChart,
	CartesianGrid,
	Cell,
	Legend,
	Line,
	LineChart,
	ReferenceLine,
	ResponsiveContainer,
	Tooltip,
	type TooltipContentProps,
	XAxis,
	YAxis,
} from "recharts";

type Value = number | null | undefined;
export type ChartDatum = { label: string; value: Value };
/** One point of every series. */
export type ChartRow = { label: string; values: Record<string, Value> };
/** A series keeps its color whatever else the chart shows. */
export type ChartSeries = { key: string; label: string; color?: string };
export type ChartKind = "bar" | "line" | "area";
type Common = {
	kind?: ChartKind;
	title: string;
	description?: string;
	className?: string;
	/** How a value reads in the table and beside the pointer. */
	format?: (value: number) => string;
	/** How a value reads on the axis. */
	tick?: (value: number) => string;
	height?: number;
};
export type ChartProps = Common &
	(
		| { data: readonly ChartDatum[]; series?: undefined; stacked?: undefined }
		| {
				data: readonly ChartRow[];
				series: readonly ChartSeries[];
				/** Series add up to one bar or area. */
				stacked?: boolean;
		  }
	);

function validData(data: readonly ChartDatum[]) {
	return data.filter((item): item is { label: string; value: number } =>
		Number.isFinite(item.value),
	);
}
const number = (value: Value): value is number => Number.isFinite(value);
// Neighbors in this order stay apart for people who see fewer colors.
const palette = [1, 2, 5, 3, 4].map(
	(n) =>
		`var(--chart-${n}, color-mix(in oklab, currentColor ${n * 18}%, gray))`,
);
export const seriesColor = (series: ChartSeries, index: number) =>
	series.color ?? palette[index % palette.length];

/** What the pointer is on. Values stand in ink, a mark carries the color. */
function Bubble({
	active,
	label,
	payload,
	format,
}: Partial<TooltipContentProps> & { format: (value: number) => string }) {
	const rows = (payload ?? []).filter((item) => number(item.value as Value));
	if (!active || !rows.length) return null;
	return (
		<div
			style={{
				background: "var(--popover, Canvas)",
				color: "var(--popover-foreground, CanvasText)",
				border: "1px solid var(--border, currentColor)",
				borderRadius: "var(--radius, .25rem)",
				padding: ".375rem .5rem",
				fontSize: ".75rem",
				lineHeight: 1.5,
			}}
		>
			<div style={{ fontWeight: 600 }}>{label}</div>
			{rows.map((item) => (
				<div
					key={String(item.dataKey)}
					style={{ display: "flex", alignItems: "center", gap: ".5rem" }}
				>
					{rows.length > 1 && (
						<>
							<span
								aria-hidden
								style={{
									width: ".5rem",
									height: ".5rem",
									background: item.color,
								}}
							/>
							<span>{item.name}</span>
						</>
					)}
					<span
						style={{
							marginLeft: "auto",
							fontVariantNumeric: "tabular-nums",
						}}
					>
						{format(item.value as number)}
					</span>
				</div>
			))}
		</div>
	);
}

// Recharts writes a grey of its own otherwise, too dark for a dark page.
const axisText = { fill: "var(--muted-foreground)", fontSize: 12 };

/**
 * One or several series as bars, lines or areas. The server and people who do
 * not see the drawing get the same values as a table.
 */
export function Chart({
	data,
	series,
	stacked,
	kind = "line",
	title,
	description,
	className,
	format = String,
	tick = format,
	height = 240,
}: ChartProps) {
	const titleId = useId();
	const descriptionId = useId();
	const [enhanced, setEnhanced] = useState(false);
	useEffect(() => {
		setEnhanced(true);
		return () => setEnhanced(false);
	}, []);
	const parts: readonly ChartSeries[] = series ?? [
		{ key: "value", label: title, color: "currentColor" },
	];
	const rows = series
		? (data as readonly ChartRow[]).map(({ label, values }) => ({
				...values,
				label,
			}))
		: validData(data as readonly ChartDatum[]);
	const common = {
		data: rows,
		margin: { top: 8, right: 12, bottom: 8, left: 0 },
	} as const;
	const mark = (one: ChartSeries, index: number) => ({
		key: one.key,
		dataKey: one.key,
		name: one.label,
		stackId: stacked ? "all" : undefined,
		isAnimationActive: false as const,
		color: seriesColor(one, index),
	});
	const axes = (
		<>
			<CartesianGrid vertical={false} stroke="var(--border, #8884)" />
			<XAxis
				tick={axisText}
				dataKey="label"
				tickLine={false}
				axisLine={{ stroke: "var(--border, #8884)" }}
				minTickGap={12}
				interval="equidistantPreserveStart"
				// A line ends at the edge, where half of its last label has no room.
				padding={kind === "bar" ? undefined : { right: 24 }}
			/>
			<YAxis
				tick={axisText}
				tickLine={false}
				axisLine={false}
				tickFormatter={tick}
				width="auto"
			/>
			<Tooltip
				cursor={
					kind === "bar"
						? { fill: "currentColor", fillOpacity: 0.06 }
						: { stroke: "currentColor", strokeOpacity: 0.4 }
				}
				isAnimationActive={false}
				content={(props) => <Bubble {...props} format={format} />}
			/>
			{parts.length > 1 && (
				<Legend
					iconType="square"
					iconSize={8}
					align="left"
					wrapperStyle={{ fontSize: ".75rem" }}
					formatter={(value) => (
						<span style={{ color: "var(--muted-foreground, inherit)" }}>
							{value}
						</span>
					)}
				/>
			)}
		</>
	);
	// A gap in the color of the page keeps stacked parts apart.
	const gap = {
		stroke: "var(--background, Canvas)",
		strokeWidth: stacked ? 2 : 0,
	};
	const content =
		kind === "bar" ? (
			// What is below zero goes down from it, instead of up from the rest.
			<BarChart {...common} stackOffset={stacked ? "sign" : undefined}>
				{axes}
				{parts.map(mark).map(({ key, color, ...props }) => (
					<Bar key={key} {...props} {...gap} fill={color} maxBarSize={36} />
				))}
			</BarChart>
		) : kind === "area" ? (
			<AreaChart {...common}>
				{axes}
				{parts.map(mark).map(({ key, color, ...props }) => (
					<Area
						key={key}
						{...props}
						type="linear"
						fill={color}
						fillOpacity={stacked ? 0.3 : 0.14}
						stroke={color}
						strokeWidth={2}
						activeDot={{ r: 4, stroke: "var(--background, Canvas)" }}
					/>
				))}
			</AreaChart>
		) : (
			<LineChart {...common}>
				{axes}
				{parts.map(mark).map(({ key, color, stackId: _, ...props }) => (
					<Line
						key={key}
						{...props}
						type="linear"
						stroke={color}
						strokeWidth={2}
						dot={false}
					/>
				))}
			</LineChart>
		);
	return (
		<Figure
			titleId={titleId}
			descriptionId={descriptionId}
			title={title}
			description={description}
			className={className}
			height={height}
			drawn={enhanced ? content : undefined}
			columns={series ? parts.map((one) => one.label) : ["Value"]}
			rows={data.map((item) => ({
				label: item.label,
				values: ("values" in item
					? parts.map((one) => item.values[one.key])
					: [item.value]
				).map((value) => (number(value) ? format(value) : "Not available")),
			}))}
		/>
	);
}

// The drawing, its name and the same values as a table.
function Figure({
	titleId,
	descriptionId,
	title,
	description,
	className,
	height,
	drawn,
	columns,
	rows,
}: {
	titleId: string;
	descriptionId: string;
	title: string;
	description?: string;
	className?: string;
	height: number;
	drawn?: React.ReactElement;
	columns: string[];
	rows: { label: string; values: string[] }[];
}) {
	return (
		<div className={className} aria-busy={!drawn}>
			<div
				role="img"
				aria-labelledby={`${titleId}${description ? ` ${descriptionId}` : ""}`}
			>
				<h2 id={titleId} className="sr-only">
					{title}
				</h2>
				{description && (
					<p id={descriptionId} className="sr-only">
						{description}
					</p>
				)}
				{drawn ? (
					<ResponsiveContainer width="100%" height={height}>
						{drawn}
					</ResponsiveContainer>
				) : (
					<svg
						aria-hidden="true"
						viewBox="0 0 100 40"
						width="100%"
						height={height}
					/>
				)}
			</div>
			{/* A table grows past a width of its own, so the box around it hides it. */}
			<div className="sr-only">
				<table>
					<caption>{title}</caption>
					<thead>
						<tr>
							<th scope="col">Label</th>
							{columns.map((column) => (
								<th key={column} scope="col">
									{column}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{rows.map((row, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: labels may repeat and rows never move
							<tr key={index}>
								<th scope="row">{row.label}</th>
								{columns.map((column, at) => (
									<td key={column}>{row.values[at]}</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</div>
	);
}

/** A step of a bridge: what it adds or takes, or the total reached so far. */
export type BridgeStep = {
	label: string;
	value: number;
	total?: boolean;
	/** Whether the change is a good one. Spending less than planned is. */
	good?: boolean;
};
/**
 * How one total becomes another, such as the budgeted result the actual one.
 * Each step starts where the last one ended. A total is drawn from zero.
 */
export function BridgeChart({
	steps,
	title,
	description,
	className,
	format = String,
	tick = format,
	height = 240,
}: Omit<Common, "kind"> & { steps: readonly BridgeStep[] }) {
	const titleId = useId();
	const descriptionId = useId();
	const [enhanced, setEnhanced] = useState(false);
	useEffect(() => setEnhanced(true), []);
	const signed = (step: BridgeStep) =>
		`${!step.total && step.value > 0 ? "+" : ""}${format(step.value)}`;
	const ink = (step: BridgeStep) =>
		step.total
			? "var(--muted-foreground, currentColor)"
			: (step.good ?? step.value >= 0)
				? "var(--chart-2, currentColor)"
				: "var(--chart-1, gray)";
	let level = 0;
	const rows = steps.map((step) => {
		const from = step.total ? 0 : level;
		level = step.total ? step.value : level + step.value;
		return { ...step, span: [from, level] };
	});
	return (
		<Figure
			titleId={titleId}
			descriptionId={descriptionId}
			title={title}
			description={description}
			className={className}
			height={height}
			columns={["Amount"]}
			rows={steps.map((step) => ({
				label: step.label,
				values: [signed(step)],
			}))}
			drawn={
				enhanced ? (
					<BarChart
						data={rows}
						margin={{ top: 8, right: 12, bottom: 8, left: 0 }}
					>
						<CartesianGrid vertical={false} stroke="var(--border, #8884)" />
						<XAxis
							tick={axisText}
							dataKey="label"
							tickLine={false}
							axisLine={false}
						/>
						<YAxis
							tick={axisText}
							tickLine={false}
							axisLine={false}
							tickFormatter={tick}
							width="auto"
						/>
						<ReferenceLine y={0} stroke="currentColor" strokeOpacity={0.4} />
						<Tooltip
							cursor={{ fill: "currentColor", fillOpacity: 0.06 }}
							isAnimationActive={false}
							content={({ active, payload }) => {
								const step = payload?.[0]?.payload as BridgeStep | undefined;
								return step ? (
									<Bubble
										active={active}
										label={step.label}
										payload={[{ ...payload?.[0], value: step.value } as never]}
										format={() => signed(step)}
									/>
								) : null;
							}}
						/>
						<Bar dataKey="span" isAnimationActive={false} maxBarSize={48}>
							{rows.map((row, index) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: labels may repeat and steps never move
								<Cell key={index} fill={ink(row)} />
							))}
						</Bar>
					</BarChart>
				) : undefined
			}
		/>
	);
}
