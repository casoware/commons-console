import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { MoneyChart, monthName } from "#/components/money-chart";
import { PageHeader, TabLink, Tabs } from "#/components/section";
import { DateSelector, rangeLabel } from "#/components/ui/date-selector";
import { NumberTicker } from "#/components/ui/number-ticker";
import { SegmentBar } from "#/components/ui/progress";
import { Stat, StatRow, statLink } from "#/components/ui/stat";
import { Dialog } from "#/features/documents/dialog";
import { formatAmount } from "../accounting/journal";
import { FormDialog, text } from "../accounting/parts";
import { type Col, Opener, Rows } from "../accounting/rows";
import { button, input, primary } from "../accounting/style";
import { HeldNotice } from "../outbound/limited";
import { collectedSegments } from "../overview/charts";
import { Part } from "../overview/parts";
import { excludedText } from "../payments/hold";
import { type buckets, collectionAction } from "../payments/model";
import { saveCollections } from "../payments/payments.functions";
import { finder } from "../properties/address";
import { filePath } from "../references/kinds";
import { nameOf } from "../references/names";
import { RecordLink } from "../references/reference";
import type { Range } from "../reports/periods";
import { getReceivables } from "./billing.functions";
import { type Books, link, useRereadMoney, useToastSave } from "./controls";
import { OpenInvoice } from "./open-invoice";
import type { Receivables as Data, HomeRow } from "./receivables.server";
import { PaymentDialog, type PaymentFor } from "./record-payment";
import { DeliveryProgress, SendInvoices } from "./send-view";

const held = (home: HomeRow) =>
	home.invoices.filter((row) =>
		["waiver", "dispute", "Processor dispute"].includes(row.excluded ?? ""),
	);
/** What the list can show. Each figure of the page opens one of these. */
const shows = {
	owing: { label: "Owing", is: (home: HomeRow) => home.owes > 0 },
	past: { label: "Past due", is: (home: HomeRow) => home.pastDue > 0 },
	soon: {
		label: "Due soon",
		is: (home: HomeRow) => home.owes > 0 && !home.pastDue && !!home.next?.soon,
	},
	later: {
		label: "Due later",
		is: (home: HomeRow) => home.owes > 0 && !home.pastDue && !home.next?.soon,
	},
	late: { label: "Late charges", is: (home: HomeRow) => home.late > 0 },
	hold: { label: "On hold", is: (home: HomeRow) => held(home).length > 0 },
	plan: {
		label: "Payment plan",
		is: (home: HomeRow) => home.invoices.some((row) => row.excluded === "plan"),
	},
	credit: { label: "Credit", is: (home: HomeRow) => home.credit > 0 },
	paid: { label: "Paid", is: (home: HomeRow) => !home.owes },
	all: { label: "All", is: () => true },
};
type Show = keyof typeof shows;
type Age = (typeof buckets)[number];
// As the address says it, without a dash that has to be encoded.
const agesInAddress: Record<string, Age> = {
	current: "Current",
	"1-29": "1–29",
	"30-59": "30–59",
	"60-89": "60–89",
	"90-119": "90–119",
	"120-up": "120+",
};
/** What the address of the page keeps. */
export type At = { show?: Show; age?: string; from?: string; to?: string };
const day = (value: unknown) =>
	typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value)
		? value
		: undefined;
export const readAt = (params: Record<string, unknown>): At => ({
	show:
		typeof params.show === "string" && params.show in shows
			? (params.show as Show)
			: undefined,
	age: String(params.age) in agesInAddress ? String(params.age) : undefined,
	from: day(params.from),
	to: day(params.to),
});
const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
// Stronger the longer it waits. What is not due yet stays grey.
const fills = [
	"bg-muted-foreground/40",
	"bg-chart-1/30",
	"bg-chart-1/45",
	"bg-chart-1/60",
	"bg-chart-1/80",
	"bg-chart-1",
];

/** What owners owe, and the homes behind every figure. */
export function Receivables({
	books,
	scope,
	at,
	go,
}: {
	// Arrives later than the page. What was not sent is in it.
	books?: Books;
	scope: string;
	at: At;
	go: (at: At) => void;
}) {
	const range = at.from && at.to ? { from: at.from, to: at.to } : undefined;
	const query = useQuery({
		queryKey: ["receivables", scope, range],
		queryFn: () => getReceivables({ data: range ?? {} }),
		placeholderData: keepPreviousData,
		retry: false,
		gcTime: 0,
	});
	const [paying, setPaying] = useState<PaymentFor | true>();
	const [sending, setSending] = useState(false);
	const list = useRef<HTMLDivElement>(null);
	const [looked, setLooked] = useState(0);
	useEffect(() => {
		if (looked) list.current?.scrollIntoView({ block: "start" });
	}, [looked]);
	const data = query.data?.result;
	if (!data)
		return (
			<>
				<PageHeader />
				{query.isPending ? (
					<p role="status">Loading what is owed…</p>
				) : (
					<p role="alert">
						{query.data?.error ??
							"What is owed did not load. Refresh the page."}
					</p>
				)}
			</>
		);
	const { access } = data;
	// A figure shows its homes, which are further down.
	const look = (next: At) => {
		go({ ...at, show: undefined, age: undefined, ...next });
		setLooked((n) => n + 1);
	};
	return (
		<div className="@container space-y-6" aria-busy={query.isFetching}>
			<PageHeader>
				{books && <DeliveryProgress books={books} />}
				<DateSelector
					label="Period of what was billed and received"
					any={nameOfYear(data.period)}
					value={range}
					onChange={(next?: Range) =>
						go({ ...at, from: next?.from, to: next?.to })
					}
					today={access.today}
					fiscal={data.fiscal}
					first={data.first}
					className="text-sm"
				/>
				<Link
					to="/app/billing"
					search={{ view: "invoices" }}
					className={button}
				>
					All invoices
				</Link>
				{(access.post || access.correct) && (
					<button
						type="button"
						className={primary}
						onClick={() => setPaying(true)}
					>
						Record payment
					</button>
				)}
			</PageHeader>
			<Key data={data} look={look} />
			{data.ledger.owed !== data.totals.owed && (
				<p role="status" className="border-l-4 border-warning px-3 py-1">
					The receivable account holds {formatAmount(data.ledger.owed)}, and the
					open invoices add up to {formatAmount(data.totals.owed)}. Entries
					without an invoice make the difference.{" "}
					<Link
						to="/app/accounting"
						search={{ section: "reports", show: "balance" }}
						className={link}
					>
						Balance sheet
					</Link>
				</p>
			)}
			<div className="grid gap-x-8 gap-y-6 @3xl:grid-cols-2 @5xl:grid-cols-3">
				<Months data={data} />
				<Attention
					data={data}
					books={books}
					look={look}
					send={() => setSending(true)}
				/>
			</div>
			<div ref={list} className="scroll-mt-(--below-bar) space-y-4">
				<Part title="Aging">
					<div className="pt-3">
						<SegmentBar
							label="What is owed, by how long it is past due"
							format={(cents) => formatAmount(cents)}
							segments={data.aging.map(({ name, cents, homes }, index) => {
								const age = Object.keys(agesInAddress).find(
									(key) => agesInAddress[key] === name,
								);
								return {
									label: name === "Current" ? "Not due yet" : `${name} days`,
									value: cents,
									fill: fills[index],
									hint: `${count(homes, "home")}. Press to list them.`,
									pressed: at.age === age,
									press: () =>
										go({
											...at,
											show: undefined,
											age: at.age === age ? undefined : age,
										}),
								};
							})}
						/>
					</div>
				</Part>
				<Homes
					key={`${at.show} ${at.age}`}
					data={data}
					at={at}
					pay={setPaying}
				/>
			</div>
			{paying && (
				<PaymentDialog
					from={paying === true ? undefined : paying}
					close={() => setPaying(undefined)}
				/>
			)}
			{sending && books && (
				<Unsent books={books} close={() => setSending(false)} />
			)}
		</div>
	);
}
const nameOfYear = ({ from, to }: Range) =>
	from.slice(0, 4) === to.slice(0, 4)
		? `Fiscal year ${to.slice(0, 4)}`
		: `Fiscal year ${from.slice(0, 4)}–${to.slice(2, 4)}`;

function Key({ data, look }: { data: Data; look: (at: At) => void }) {
	const { totals, period, waiting } = data;
	const owing = data.homes.filter(shows.owing.is).length;
	const past = data.homes.filter(shows.past.is).length;
	const late = data.homes.filter(shows.late.is).length;
	const credit = data.homes.filter(shows.credit.is).length;
	const share = period.billed
		? Math.floor((period.collected / period.billed) * 100)
		: 0;
	const money = (cents: number) => (
		<NumberTicker value={cents} format={formatAmount} />
	);
	const figure = (show: Show, inside: ReactNode) => (
		<button
			type="button"
			className={`${statLink} w-full text-left`}
			onClick={() => look({ show })}
		>
			{inside}
		</button>
	);
	return (
		<StatRow
			aria-label="Key figures"
			// Two rows of three until all six fit beside each other.
			className="@xl:[&>li]:basis-1/4 @min-[60rem]:[&>li]:basis-0"
		>
			<li>
				{figure(
					"owing",
					<Stat
						label="Owed now"
						value={money(totals.owed)}
						note={owing ? count(owing, "home") : "Nothing open"}
					/>,
				)}
			</li>
			<li>
				{figure(
					"past",
					<Stat
						label="Past due"
						value={money(data.pastDue)}
						note={past ? count(past, "home") : "None late"}
						tone={past ? "warning" : undefined}
					/>,
				)}
			</li>
			<li className="@3xl:min-w-52!">
				<div className={`${statLink} hover:bg-transparent`}>
					<Stat
						label={`Collected, ${period.asked ? rangeLabel(period) : nameOfYear(period).toLowerCase()}`}
						value={money(period.collected)}
						note={`${share}% of ${formatAmount(period.billed)} billed`}
					>
						<div className="pt-1" title={parts(data)}>
							<SegmentBar
								bare
								label={parts(data)}
								format={(cents) => formatAmount(cents)}
								segments={collectedSegments(period)}
							/>
						</div>
					</Stat>
				</div>
			</li>
			<li>
				{figure(
					"late",
					<Stat
						label="Late charges open"
						value={money(data.late)}
						note={late ? count(late, "home") : "None open"}
					/>,
				)}
			</li>
			<li>
				<Link
					to="/app/billing"
					search={{ view: "deposits" }}
					className={statLink}
				>
					<Stat
						label="Waiting for deposit"
						value={money(totals.undeposited)}
						note={
							waiting.count
								? `${waiting.count}, the oldest ${days(waiting.days)}`
								: "All deposited"
						}
					/>
				</Link>
			</li>
			<li>
				{figure(
					"credit",
					<Stat
						label="Credits held"
						value={money(totals.credit)}
						note={credit ? count(credit, "home") : "None"}
					/>,
				)}
			</li>
		</StatRow>
	);
}
const parts = ({ period }: Data) =>
	collectedSegments(period)
		.map(({ label, value }) => `${label} ${formatAmount(value)}`)
		.join(" · ");

/** What was billed and what came in, by month and since the period began. */
function Months({ data: { months } }: { data: Data }) {
	const long = months.some(
		({ from, to }) => from.slice(0, 7) !== to.slice(0, 7),
	);
	const label = ({ from }: { from: string }) =>
		long ? from.slice(0, 4) : monthName(from, months.length > 12);
	const series = [
		{ key: "billed", label: "Billed", color: "var(--chart-3)" },
		{ key: "received", label: "Received", color: "var(--chart-2)" },
	];
	let billed = 0;
	let received = 0;
	const since = months.map((month) => {
		billed += month.billed;
		received += month.received;
		return { label: label(month), values: { billed, received } };
	});
	return (
		<>
			<Part title={`Billed and received by ${long ? "year" : "month"}`}>
				<div
					className="pt-3"
					title="Received counts every payment that came in, also for older invoices"
				>
					<MoneyChart
						kind="bar"
						height={200}
						title={`What was billed and received by ${long ? "year" : "month"}`}
						series={series}
						data={months.map((month) => ({
							label: label(month),
							values: { billed: month.billed, received: month.received },
						}))}
					/>
				</div>
			</Part>
			<Part title="Running total">
				<div className="pt-3">
					<MoneyChart
						height={200}
						title="What was billed and received since the period began"
						series={series}
						data={since}
					/>
				</div>
			</Part>
		</>
	);
}

type Notice = {
	key: string;
	what: ReactNode;
	note?: string;
	cents?: number;
};
/** What somebody should look at, the longest waiting first. */
function Attention({
	data,
	books,
	look,
	send,
}: {
	data: Data;
	books?: Books;
	look: (at: At) => void;
	send: () => void;
}) {
	const { homes, access, waiting } = data;
	const name = (home: HomeRow) => <HomeName home={home} access={access} />;
	const unsent = access.send ? (books?.undelivered.length ?? 0) : 0;
	const more = (label: string, show: Show) => (
		<button type="button" className="underline" onClick={() => look({ show })}>
			{label}
		</button>
	);
	const past = homes
		.filter(shows.past.is)
		.sort((a, b) => b.age - a.age || b.pastDue - a.pastDue);
	// Credit that could pay something first.
	const credit = homes
		.filter(shows.credit.is)
		.sort((a, b) => Number(b.owes > 0) - Number(a.owes > 0));
	const stopped = homes.flatMap((home) =>
		held(home).map((row) => ({ home, row })),
	);
	const groups: { key: string; head: ReactNode; n: number; rows: Notice[] }[] =
		[
			{
				key: "past",
				head: more("Oldest balances", "past"),
				n: past.length,
				rows: past.slice(0, 3).map((home) => ({
					key: home.id,
					what: name(home),
					note: days(home.age),
					cents: home.pastDue,
				})),
			},
			{
				key: "checks",
				head: (
					<Link
						to="/app/billing"
						search={{ view: "deposits" }}
						className="underline"
					>
						Waiting for deposit
					</Link>
				),
				n: waiting.count,
				rows: waiting.rows.slice(0, 2).map((row) => ({
					key: row.id,
					what: (
						<RecordLink id={row.id} className="underline">
							{row.home ?? row.who}
						</RecordLink>
					),
					note: days(row.days),
					cents: row.cents,
				})),
			},
			{
				key: "credit",
				head: more("Credit not used", "credit"),
				n: credit.length,
				rows: credit.slice(0, 2).map((home) => ({
					key: home.id,
					what: name(home),
					note: home.owes ? `owes ${formatAmount(home.owes)}` : undefined,
					cents: home.credit,
				})),
			},
			{
				key: "hold",
				head: more("On hold", "hold"),
				n: stopped.length,
				rows: stopped.slice(0, 2).map(({ home, row }) => ({
					key: row.id,
					what: name(home),
					note:
						row.excluded === "waiver"
							? "No late charges"
							: excludedText(row.excluded ?? ""),
					cents: row.remaining,
				})),
			},
		].filter((group) => group.n > 0);
	return (
		<Part title="Needs attention">
			{!groups.length && !unsent && !data.drafts && (
				<p className="py-2 text-sm text-muted-foreground">Nothing.</p>
			)}
			<div className="divide-y text-sm">
				{(unsent > 0 || (access.post && data.drafts > 0)) && (
					<p className="flex flex-wrap gap-x-5 py-1.5">
						{unsent > 0 && (
							<button type="button" className="underline" onClick={send}>
								{count(unsent, "invoice")} not sent
							</button>
						)}
						{access.post && data.drafts > 0 && (
							<Link
								to="/app/billing"
								search={{ view: "draft" }}
								className="underline"
							>
								{count(data.drafts, "draft")} to issue
							</Link>
						)}
					</p>
				)}
				{groups.map((group) => (
					<div key={group.key} className="py-1.5">
						<h3 className="text-muted-foreground">
							{group.head} <span className="tabular-nums">{group.n}</span>
						</h3>
						<ul>
							{group.rows.map((row) => (
								<li key={row.key} className="flex items-baseline gap-2">
									<span className="min-w-0 flex-1 truncate">{row.what}</span>
									<span className="shrink-0 text-xs text-muted-foreground tabular-nums">
										{row.note}
									</span>
									<span className="w-20 shrink-0 text-right tabular-nums">
										{row.cents !== undefined && formatAmount(row.cents)}
									</span>
								</li>
							))}
						</ul>
					</div>
				))}
			</div>
		</Part>
	);
}
/** A home, which opens its own page where that is allowed. */
function HomeName({ home, access }: { home: HomeRow; access: Data["access"] }) {
	return home.isHome && access.homes ? (
		<RecordLink id={home.id} className="underline" title={home.owner}>
			{home.home}
		</RecordLink>
	) : (
		home.home
	);
}

/** One row for each home, with its open invoices inside. */
function Homes({
	data,
	at,
	pay,
}: {
	data: Data;
	at: At;
	pay: (from: PaymentFor) => void;
}) {
	const { access, homes } = data;
	const [words, setWords] = useState("");
	const [open, setOpen] = useState("");
	const [chosen, setChosen] = useState<string[]>([]);
	const age = at.age ? agesInAddress[at.age] : undefined;
	const show: Show = at.show ?? "owing";
	const found = finder(words);
	const number = words.trim().toLowerCase();
	const rows = homes.filter(
		(home) =>
			(age ? home.buckets[age] > 0 : shows[show].is(home)) &&
			(found(home.home, home.owner, ...home.invoices.map((row) => row.payer)) ||
				home.invoices.some((row) => row.number.toLowerCase().includes(number))),
	);
	const marked = rows.filter((home) => chosen.includes(home.id));
	const credits = rows.some((home) => home.credit > 0);
	const choices = (Object.keys(shows) as Show[]).flatMap((id) => {
		const n = homes.filter(shows[id].is).length;
		// What nobody has now is left out, except for what people look for.
		return n || id === show || ["owing", "past", "soon", "paid"].includes(id)
			? [{ id, n }]
			: [];
	});
	const columns: Col<HomeRow>[] = [
		{
			title: "Home",
			value: (home) => home.home,
			grows: true,
			show: (home) =>
				home.owes || home.credit ? (
					<Opener
						open={open === home.id}
						onClick={() => setOpen(open === home.id ? "" : home.id)}
					>
						{home.home}
					</Opener>
				) : (
					<HomeName home={home} access={access} />
				),
		},
		{
			title: "Owner",
			value: (home) => (home.owner === home.home ? "" : home.owner),
			show: (home) =>
				home.owner !== home.home && (
					<span className="lg:whitespace-nowrap">{home.owner}</span>
				),
			wide: true,
		},
		{
			title: "Marks",
			value: (home) => marks(home).join(", "),
			show: (home) => (
				<span className="lg:whitespace-nowrap">{marks(home).join(", ")}</span>
			),
			wide: true,
		},
		{
			title: "Last payment",
			value: (home) => home.last?.on ?? "",
			show: (home) =>
				home.last && (
					<span title={formatAmount(home.last.cents)}>{home.last.on}</span>
				),
			wide: true,
		},
		{
			title: "Oldest",
			hint: "How long the oldest open amount is past due",
			value: (home) => home.age,
			show: (home) =>
				home.age
					? days(home.age)
					: home.next && (
							<span className="text-muted-foreground">due {home.next.on}</span>
						),
			amount: true,
		},
		{
			title: "Past due",
			value: (home) => home.pastDue,
			show: (home) => (home.pastDue ? formatAmount(home.pastDue) : ""),
			amount: true,
			wide: true,
		},
		...(credits
			? [
					{
						title: "Credit",
						value: (home: HomeRow) => home.credit,
						show: (home: HomeRow) =>
							home.credit ? formatAmount(home.credit) : "",
						amount: true as const,
						wide: true as const,
					},
				]
			: []),
		{
			title: "Owes",
			value: (home) => home.owes,
			show: (home) => formatAmount(home.owes),
			amount: true,
		},
	];
	const sum = (of: (home: HomeRow) => number) =>
		formatAmount(rows.reduce((n, home) => n + of(home), 0));
	return (
		<section aria-label="Homes" className="space-y-2">
			<div className="flex flex-wrap items-end gap-x-4 gap-y-2">
				<div className="min-w-0 grow">
					<Tabs label="Which homes">
						{choices.map(({ id, n }) => (
							<TabLink
								key={id}
								to="/app/billing"
								search={
									{
										from: at.from,
										to: at.to,
										show: id === "owing" ? undefined : id,
									} satisfies At as never
								}
								resetScroll={false}
								current={!age && id === show}
								count={n}
								countLabel="homes"
							>
								{shows[id].label}
							</TabLink>
						))}
					</Tabs>
				</div>
				<input
					type="search"
					aria-label="Search by address, owner or invoice number"
					placeholder="Address, owner or number"
					className="field min-h-9 w-60 max-sm:w-full"
					value={words}
					onChange={(event) => setWords(event.target.value)}
				/>
			</div>
			{age && (
				<p className="flex items-center gap-2 text-sm">
					{age === "Current" ? "Not due yet" : `${age} days past due`}
					<Link
						to="/app/billing"
						search={{ from: at.from, to: at.to }}
						resetScroll={false}
						className="underline"
					>
						Show all
					</Link>
				</p>
			)}
			{marked.length > 0 && (
				<Bulk homes={marked} access={access} clear={() => setChosen([])} />
			)}
			<Rows
				label="Homes"
				rows={rows}
				id={(home) => home.id}
				columns={columns}
				sort={
					["paid", "all"].includes(show) && !age
						? undefined
						: { by: show === "credit" ? "Credit" : "Oldest", down: true }
				}
				open={open}
				onOpen={setOpen}
				empty={
					words.trim()
						? "No home matches."
						: homes.length
							? "No home here."
							: "Nothing was billed yet."
				}
				chosen={
					access.send || access.export
						? {
								ids: chosen,
								change: setChosen,
								can: (home) => home.owes > 0,
								name: (home) => home.home,
							}
						: undefined
				}
				detail={(home) => <OpenHome home={home} data={data} pay={pay} />}
				footer={
					rows.length > 1 && (
						<tr className="font-medium">
							{(access.send || access.export) && <td />}
							<td>{count(rows.length, "home")}</td>
							<td className="max-md:hidden" />
							<td className="max-md:hidden" />
							<td className="max-md:hidden" />
							<td />
							<td className="text-right tabular-nums max-md:hidden">
								{sum((home) => home.pastDue)}
							</td>
							{credits && (
								<td className="text-right tabular-nums max-md:hidden">
									{sum((home) => home.credit)}
								</td>
							)}
							<td className="text-right tabular-nums">
								{sum((home) => home.owes)}
							</td>
						</tr>
					)
				}
			/>
		</section>
	);
}
function marks(home: HomeRow) {
	const all = home.invoices.flatMap((row) => [
		row.excluded === "waiver"
			? "No late charges"
			: row.excluded && row.excluded !== "Historical balance"
				? excludedText(row.excluded)
				: "",
		row.former ? "Former owner" : "",
		row.escalate ? "Escalation due" : "",
	]);
	return [...new Set(all.filter(Boolean))];
}

function OpenHome({
	home,
	data,
	pay,
}: {
	home: HomeRow;
	data: Data;
	pay: (from: PaymentFor) => void;
}) {
	const { access } = data;
	return (
		<div className="space-y-3 px-1 py-2">
			{home.invoices.map((row) => (
				<OpenInvoice
					key={row.id}
					row={row}
					access={access}
					standing={data.lateCharges}
					// Somebody else was billed, such as the owner before.
					payer={row.payer === home.owner ? undefined : row.payer}
				/>
			))}
			<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
				{home.isHome && (access.post || access.correct) && (
					<button
						type="button"
						className={button}
						onClick={() => pay({ propertyId: home.id })}
					>
						Record payment
					</button>
				)}
				{home.credit > 0 && (
					<span className="tabular-nums">
						{formatAmount(home.credit)} credit held
					</span>
				)}
				{home.isHome && access.homes && (
					<RecordLink id={home.id} className={link}>
						Everything about this home
					</RecordLink>
				)}
			</div>
		</div>
	);
}

/** What can be done for the chosen homes together. */
function Bulk({
	homes,
	access,
	clear,
}: {
	homes: HomeRow[];
	access: Data["access"];
	clear: () => void;
}) {
	const [method, setMethod] = useState<"email" | "postal">();
	const late = homes.flatMap((home) =>
		home.invoices.filter((row) => row.remindable),
	);
	const aside = homes.flatMap((home) => home.invoices).length - late.length;
	const names = homes.flatMap((home) =>
		home.isHome ? (nameOf(home.id) ?? []) : [],
	);
	return (
		<div className="sticky top-(--below-bar) z-10 flex flex-wrap items-center gap-2 border bg-background px-3 py-2 text-sm">
			<span className="mr-auto font-medium">
				{count(homes.length, "home")} chosen
			</span>
			{access.send && (
				<>
					<button
						type="button"
						className={button}
						disabled={!late.length}
						title={
							late.length
								? undefined
								: "Nothing of theirs is past due and free of a hold"
						}
						onClick={() => setMethod("email")}
					>
						Email a reminder
					</button>
					<button
						type="button"
						className={button}
						disabled={!late.length}
						onClick={() => setMethod("postal")}
					>
						Record paper reminders
					</button>
				</>
			)}
			{access.export && names.length > 0 && (
				<a
					className={button}
					target="_blank"
					rel="noreferrer"
					href={filePath("billing", names.join(","), { type: "open" })}
				>
					Print open invoices
				</a>
			)}
			<button type="button" className={button} onClick={clear}>
				Clear
			</button>
			{method && (
				<Remind
					method={method}
					rows={late}
					aside={aside}
					today={access.today}
					close={() => setMethod(undefined)}
					done={clear}
				/>
			)}
		</div>
	);
}
function Remind({
	method,
	rows,
	aside,
	today,
	close,
	done,
}: {
	method: "email" | "postal";
	rows: HomeRow["invoices"];
	aside: number;
	today: string;
	close: () => void;
	done: () => void;
}) {
	const reread = useRereadMoney();
	return (
		<FormDialog
			title={method === "email" ? "Email a reminder" : "Record paper reminders"}
			submit={
				method === "email"
					? `Send ${count(rows.length, "reminder")}`
					: `Record ${count(rows.length, "reminder")}`
			}
			close={close}
			save={async (fields) => {
				const told: string[] = [];
				// The server takes so many at a time.
				for (let start = 0; start < rows.length; start += 200) {
					const { result, error } = await saveCollections({
						data: collectionAction.parse({
							action: "follow",
							ids: rows.slice(start, start + 200).map((row) => row.id),
							method,
							sentOn: text(fields, "on") || undefined,
						}),
					});
					if (error) return error;
					if (result) told.push(result);
				}
				toast.success(told.join(" · "));
				await reread();
				done();
			}}
		>
			<p>
				{count(rows.length, "invoice")} past due,{" "}
				{formatAmount(rows.reduce((n, row) => n + row.remaining, 0))}
				{aside > 0 &&
					`. ${count(aside, "other invoice")} of these homes ${aside === 1 ? "is" : "are"} not due, on hold or left without reminders`}
				.
			</p>
			{method === "email" ? (
				<HeldNotice
					separate
					addresses={rows.flatMap((row) => row.email ?? [])}
				/>
			) : (
				<label className="block">
					Mailed on
					<input
						type="date"
						name="on"
						required
						max={today}
						defaultValue={today}
						className={input}
					/>
				</label>
			)}
		</FormDialog>
	);
}

/** Issued invoices that nobody was sent yet. */
function Unsent({ books, close }: { books: Books; close: () => void }) {
	const save = useToastSave();
	const rows = books.undelivered.flatMap((row) => {
		const invoice = books.invoices.find((one) => one.id === row.id);
		return invoice ? [{ ...row, invoice }] : [];
	});
	const [chosen, setChosen] = useState(() => rows.map((row) => row.id));
	// Everything is sent.
	const none = !rows.length;
	useEffect(() => {
		if (none) close();
	}, [none, close]);
	return (
		<Dialog title="Invoices not sent yet" wide close={close}>
			<div className="space-y-3">
				<SendInvoices
					books={books}
					save={save}
					rows={rows.filter((row) => chosen.includes(row.id))}
				/>
				<Rows
					label="Invoices not sent yet"
					rows={rows}
					id={(row) => row.id}
					empty="All invoices were sent."
					size={20}
					chosen={{
						ids: chosen,
						change: setChosen,
						can: () => true,
						name: (row) => row.invoice.displayNumber,
					}}
					columns={[
						{
							title: "Number",
							value: (row) => row.invoice.displayNumber,
							show: (row) => (
								<span className="whitespace-nowrap">
									{row.invoice.displayNumber}
								</span>
							),
						},
						{
							title: "Home",
							value: (row) =>
								row.invoice.snapshot.property ??
								row.invoice.snapshot.recipient.name,
							grows: true,
						},
						{
							title: "By",
							value: (row) => (row.method === "email" ? "Email" : "Paper"),
						},
						{
							title: "Amount",
							value: (row) => row.invoice.remaining,
							show: (row) => formatAmount(row.invoice.remaining),
							amount: true,
						},
					]}
				/>
			</div>
		</Dialog>
	);
}
