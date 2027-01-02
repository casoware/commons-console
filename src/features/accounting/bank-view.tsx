import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { Hint } from "#/components/hint";
import { PageHeader, Toolbar } from "#/components/section";
import { plusDays } from "#/features/payments/model";
import { nameOf } from "#/features/references/names";
import { idIf, useOpenRecord } from "#/features/references/record";
import { RecordLink } from "#/features/references/reference";
import { bankLabel, bankSource, explain } from "./bank-balance";
import { moment } from "./feed-view";
import type { AccountingChange, Finance } from "./finance";
import { getFinance, saveFinance } from "./finance.functions";
import { parseAmount } from "./journal";
import { LineWork, plainAccounts, RuleMode, setText } from "./line-view";
import { useOpenRow } from "./open-row";
import {
	books,
	dollars,
	Failed,
	type Figure,
	Figures,
	FormDialog,
	loading,
	Said,
	text,
	useChange,
	useDialogSave,
} from "./parts";
import { QuickButton, usualAccount } from "./quick-entry";
import {
	apart,
	isCheck,
	type Kind,
	kindOf,
	kinds,
	type Line,
	pairOf,
	reviewOf,
	type States,
	type Suggestion,
	states,
	unnumbered,
	usualFund,
} from "./review";
import { type Col, Opener, Rows } from "./rows";
import { exceptionReasons, feedStates } from "./simplefin";
import { checkOf, isJoined, nearDays, saidCheck } from "./statements";
import { button, input, primary } from "./style";
import type { Figures as Numbers, PageProps } from "./workspace";

const chip =
	"min-h-8 rounded-full border px-3 hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground";
type Bank = Numbers["banks"][number];
/** What the page says about a line, and what one press can do. */
type Offer = {
	text: string;
	why?: string;
	// How far the entry is from the bank's date, when that speaks against it.
	gap?: string;
	action?: { label: string; run: () => unknown };
};
// How far back the matches of the application are counted on the page.
const recentDays = 30;

/** When the application last matched what is clear, or that it does not. */
export function LastMatched({ figures, open }: PageProps) {
	const { matching, banks } = figures;
	if (!banks.length) return null;
	return matching.active ? (
		matching.ranAt && (
			<span
				className="text-sm text-muted-foreground"
				title="New lines and entries are matched within a minute. Nothing changed since then."
			>
				Lines last matched {moment(matching.ranAt, figures.zone)}
			</span>
		)
	) : (
		<button
			type="button"
			className="text-left text-sm text-muted-foreground underline"
			onClick={() => open("banks")}
		>
			Automatic matching is off
		</button>
	);
}

/** Whether the feed works. It opens the setup when something is wrong. */
export function FeedState({ figures, open }: PageProps) {
	const { feed } = figures;
	if (!feed) return null;
	const fine = feed.state === "working";
	return fine ? (
		<span className="text-sm text-muted-foreground">
			Feed working, last updated {moment(feed.at, figures.zone)}
		</span>
	) : (
		<button
			type="button"
			className="text-left text-sm text-destructive underline"
			onClick={() => open("banks")}
		>
			{feed.state === "behind"
				? "The feed is behind"
				: `Feed: ${feedStates[feed.state].toLowerCase()}`}
			, last updated {moment(feed.at, figures.zone)}
		</button>
	);
}

/** The chosen bank account, or the first one. */
export function BankPicker({
	banks,
	bank,
	pick,
	counts,
}: {
	banks: Bank[];
	bank: Bank;
	pick: (code: string) => void;
	counts?: boolean;
}) {
	return banks.length > 1 ? (
		<select
			aria-label="Bank account"
			className="field min-h-9 max-w-full font-medium"
			value={bank.code}
			onChange={(event) => pick(event.target.value)}
		>
			{banks.map((row) => (
				<option key={row.id} value={row.code}>
					{row.code} · {row.name}
					{counts && row.review ? ` · ${row.review} to review` : ""}
				</option>
			))}
		</select>
	) : (
		<strong className="py-1.5">{bank.name}</strong>
	);
}
/** The bank's balance, the books, and what explains a difference. */
export function bankFigures(
	bank: Bank,
	// For somebody who may add a file.
	open?: PageProps["open"],
): (Figure | undefined)[] {
	const compared = bank.compared;
	const result = compared && explain(compared);
	const why =
		result?.difference && compared
			? [
					`${compared.notInRegister.count} bank lines without an entry, ${dollars(compared.notInRegister.cents)}`,
					`${compared.notAtBank.count} entries the bank has not shown, ${dollars(-compared.notAtBank.cents)}`,
					result.pendingCounted &&
						`pending lines the bank already counts, ${dollars(compared.pending.cents)}`,
					`left to explain, ${dollars(result.rest)}`,
				]
					.filter(Boolean)
					.join("; ")
			: undefined;
	return [
		compared
			? {
					label: bankLabel(compared),
					value: dollars(compared.bank),
					hint: bankSource(compared),
				}
			: bank.unstated && open
				? {
						label: "At the bank",
						value: (
							<button
								type="button"
								className="text-left font-normal underline"
								title="The lines of the file are here, but not its running balance. Choose the column of the running balance when you add it. No line is added twice."
								onClick={() =>
									open("banks", { bank: bank.code, show: "import" })
								}
							>
								Add the bank file again to show the bank’s balance
							</button>
						),
					}
				: undefined,
		compared && compared.register !== null
			? { label: "In the books then", value: dollars(compared.register) }
			: { label: "In the books", value: dollars(bank.balance) },
		result?.difference
			? {
					label: "Difference",
					value: dollars(result.difference),
					hint: why,
					alert: !!result.rest,
				}
			: undefined,
		{
			label: "Reconciled through",
			value: bank.reconciled
				? `${bank.reconciled.through} · ${dollars(bank.reconciled.closing)}`
				: "Never",
		},
	];
}

/** The bank's lines that need an answer, each with what it probably is. */
export function BankReview(props: PageProps) {
	const { setup, figures, scope, at, open } = props;
	const query = useQuery({
		queryKey: [books, "finance", scope],
		queryFn: () => getFinance(),
		retry: false,
	});
	const change = useChange();
	const saveDialog = useDialogSave();
	const [words, setWords] = useState("");
	// The line that the address names.
	const opened = idIf(useOpenRecord(), "LINE") ?? "";
	const openRow = useOpenRow();
	// The list it was in when it opened. An answer takes it to another one.
	const origin = useRef<{ id: string; tab: keyof States }>(undefined);
	const [ids, setIds] = useState<string[]>([]);
	const [asking, setAsking] = useState<
		"line" | "rules" | "aside" | "unread" | "numbers"
	>();
	// Only the lines with suggestions of one kind.
	const [only, setOnly] = useState<Kind>();
	// Under Done, only what the application matched by itself.
	const [alone, setAlone] = useState(false);
	// Lines whose check number was just kept, to undo it.
	const [numbered, setNumbered] = useState<string[]>([]);
	// The account with lines to review, and still the same after the last one.
	const [first] = useState(
		() => (figures.banks.find((row) => row.review) ?? figures.banks[0])?.id,
	);
	const named = query.data?.transactions.find((row) => row.id === opened);
	const bank =
		figures.banks.find((row) => row.id === named?.bankId) ??
		figures.banks.find((row) => row.code === at.bank) ??
		figures.banks.find((row) => row.id === first) ??
		figures.banks[0];
	const view = useMemo(
		() => query.data && bank && reviewOf(query.data, bank.id),
		[query.data, bank],
	);
	if (!bank)
		return (
			<>
				<PageHeader />
				<p>
					No bank account yet.{" "}
					<button
						type="button"
						className="underline"
						onClick={() => open("banks")}
					>
						Set one up
					</button>
				</p>
			</>
		);
	if (query.isError) return <Failed error={query.error} />;
	if (query.isPending || !view) return loading;
	const data = query.data;
	const may = data.access.correct;
	const tabs = Object.keys(states) as (keyof States)[];
	if (named && origin.current?.id !== named.id)
		origin.current = {
			id: named.id,
			tab: view.review.some(({ line }) => line.id === named.id)
				? "review"
				: (tabs.find(
						(key) =>
							key !== "review" && view[key].some((row) => row.id === named.id),
					) ?? "review"),
		};
	const tab =
		(named && origin.current?.tab) ??
		tabs.find((key) => key === at.show) ??
		"review";
	const setOpened = (id: string) => openRow(id, { bank: bank.code, show: tab });
	const go = (show: keyof States, code = bank.code, automatic = false) => {
		setIds([]);
		setAlone(automatic);
		setOnly(undefined);
		if (code !== bank.code) setNumbered([]);
		open("bank", { show, bank: code });
	};
	const save = async (data: AccountingChange, done: string) => {
		const answer = await change.run(() => saveFinance({ data }), done);
		// The line is answered, and the list goes on without it.
		if (answer && opened) setOpened("");
		return answer;
	};
	const suggestions = new Map(
		view.review.map(({ line, suggestion }) => [line.id, suggestion]),
	);
	const near = new Map(view.review.map((row) => [row.line.id, row.near]));
	const held = new Map(view.review.map((row) => [row.line.id, row.held]));
	// The day on which the application matched a line by itself.
	const automatic = new Map(
		data.matches.flatMap((row) =>
			row.automatic ? [[row.transactionId, row.on] as const] : [],
		),
	);
	const made = view.done.flatMap((line) => automatic.get(line.id) ?? []);
	const since = [
		plusDays(figures.today, -recentDays),
		[...made, figures.today].sort()[0],
	].sort()[1];
	const recent = made.filter((day) => day >= since).length;
	const counts = (Object.keys(kinds) as Kind[]).flatMap((kind) => {
		const count = view.review.filter(
			({ suggestion }) => kindOf(suggestion) === kind,
		).length;
		return count ? [{ kind, count }] : [];
	});
	// The last line of a kind takes its filter with it.
	const filter = counts.find((row) => row.kind === only)?.kind;
	const wanted = view.review.filter(
		({ suggestion }) => !filter || kindOf(suggestion) === filter,
	);
	const listed: Line[] = (
		tab === "review"
			? wanted.map(({ line }) => line)
			: tab === "done" && alone
				? view.done.filter((line) => automatic.has(line.id))
				: view[tab]
	).filter((line) =>
		`${nameOf(line.id) ?? ""} ${line.occurredOn} ${line.checkNumber ?? ""} ${line.reference ?? ""} ${line.description} ${dollars(line.cents)}`
			.toLowerCase()
			.includes(words.trim().toLowerCase()),
	);
	// What several lines at once can be accepted with.
	const pairs = (rows: typeof view.review) =>
		rows.flatMap((row) => pairOf(row) ?? []);
	const choices = (["clear", "group"] as const).flatMap((kind) => {
		const rows = pairs(
			wanted.filter(({ suggestion }) => kindOf(suggestion) === kind),
		);
		return rows.length > 1 ? [{ kind, rows }] : [];
	});
	const shut = (line: Line) =>
		!!bank.reconciled && line.occurredOn <= bank.reconciled.through;
	const matchedIds = new Set(data.matches.map((row) => row.transactionId));
	/** A match that can still be undone. */
	const undoable = (line: Line) => matchedIds.has(line.id) && !shut(line);
	const chosen =
		tab === "done"
			? view.done
					.filter((line) => ids.includes(line.id) && undoable(line))
					.map((line) => line.id)
			: ids.filter((id) => suggestions.has(id));
	const ready = pairs(view.review).filter((row) =>
		chosen.includes(row.transactionId),
	);
	const name = (accountId?: string) => {
		const row = setup.accounts.find((one) => one.id === accountId);
		return row ? `${row.code} · ${row.name}` : "";
	};
	const fund = (accountId: string) =>
		usualFund(
			accountId,
			figures.balances,
			setup.funds,
			figures.banks.find((row) => row.accountId === accountId)?.name,
		) ?? "";
	const accountOf = (bankId: string) =>
		figures.banks.find((row) => row.id === bankId);
	const possible = plainAccounts(setup, figures.banks);
	const guess = (suggestion: Extract<Suggestion, { kind: "record" }>) =>
		possible.find((row) => row.id === suggestion.accountId) ??
		(suggestion.because === "words" && suggestion.as !== "other"
			? usualAccount(suggestion.as, possible, figures.usual)
			: undefined);
	const ending = { fund: setup.funds.filter((row) => row.active).length > 1 };

	const offer = (
		line: Line,
		suggestion: Suggestion = suggestions.get(line.id) ?? { kind: "none" },
	): Offer => {
		const act = (label: string, action: AccountingChange, done: string) => ({
			label,
			run: () => save(action, done),
		});
		switch (suggestion.kind) {
			case "copy": {
				const { other } = suggestion;
				// The bank posted what it listed as pending before.
				if (other?.pending && !line.pending && other.cents === line.cents)
					return {
						text: `Looks like the pending line of ${other.occurredOn}, posted now`,
						why: `“${other.description}”. Open the line if they are two`,
						action: act(
							"Same line",
							{
								action: "resolve",
								transactionId: line.id,
								resolution: "advance",
							},
							"One line now. It is under For review until it is matched.",
						),
					};
				return {
					text: `Perhaps the same as the line of ${other?.occurredOn ?? "another day"}`,
				};
			}
			case "match": {
				const { lines, days: n, reasons, named } = suggestion.candidate;
				const numbered = reasons.includes("Check");
				const told = [
					reasons.includes("Payout") && "payout",
					numbered && "check number",
					named
						? "name"
						: reasons.some((one) =>
								["Reference", "Counterparty"].includes(one),
							) && "reference",
				].filter(Boolean);
				return {
					text: `Matches ${lines[0].about ?? lines[0].reference}`,
					gap: Math.abs(n) > nearDays ? apart(n) : undefined,
					why: [
						`${lines[0].day}, ${apart(n)}`,
						told.length && `the bank gives the same ${told.join(" and ")}`,
						isCheck(line) && !numbered && "no check number says it is this one",
					]
						.filter(Boolean)
						.join("; "),
					action: act(
						"Accept",
						{
							action: "match",
							transactionId: line.id,
							lineIds: lines.map((row) => row.id),
						},
						"Matched.",
					),
				};
			}
			case "group": {
				const { items, candidate } = suggestion;
				return {
					text: `${items.length} lines match ${items.length} entries of the same amount on this day`,
					why: `Which is which does not matter to the books. This one goes with ${candidate.lines[0].about ?? candidate.lines[0].reference}`,
					action: act(
						`Accept all ${items.length}`,
						{ action: "accept", items },
						`${items.length} matched.`,
					),
				};
			}
			case "several":
				return {
					text: `${suggestion.count} entries have this amount: choose`,
				};
			case "set": {
				const { sets } = suggestion;
				const [{ units, lineIds, days: n }] = sets;
				if (sets.length > 1)
					return {
						text: "Several sets add up: choose",
						why: `${sets
							.slice(0, 3)
							.map((one) => setText(one, false))
							.join("; or ")}${sets.length > 3 ? "; or others" : ""}`,
					};
				return {
					text: `Matches ${units.length} entries that add up: ${setText(sets[0])}`,
					gap: n < -nearDays ? apart(n) : undefined,
					why: n
						? `${units[units.length - 1].lines[0].day} to ${units[0].lines[0].day}, up to ${apart(n)}`
						: `All of ${line.occurredOn}, the same day`,
					action: act(
						"Accept",
						{ action: "match", transactionId: line.id, lineIds },
						`Matched to ${units.length} entries.`,
					),
				};
			}
			case "near": {
				const { near, idea } = suggestion;
				const other =
					idea && offer(line, idea).text.replace(/^./, (a) => a.toLowerCase());
				return {
					text: `${near.count === 1 ? "1 unmatched entry" : `${near.count} unmatched entries`} near this date: open to choose`,
					why: `${near.count === 1 ? "It comes" : "Together they come"} to ${dollars(near.cents)}, and nothing has this amount${idea ? `. If it is something else, record it there (${other})` : ""}`,
				};
			}
			case "transfer": {
				const other = accountOf(suggestion.bankId);
				return {
					text: `Looks like a transfer ${line.cents < 0 ? "to" : "from"} ${other?.name ?? "another account"}`,
					why: `Its line of ${suggestion.pair.occurredOn} has the same amount${suggestion.recorded ? ". An entry with this amount is in the books: match that, or open the line to record the transfer" : ""}`,
					action:
						data.access.post && other && !suggestion.recorded
							? act(
									"Record transfer",
									{
										action: "record",
										transactionId: line.id,
										fundId: fund(bank.accountId),
										entry: {
											kind: "transfer",
											bankId: other.id,
											fundId: fund(other.accountId),
											transactionId: suggestion.pair.id,
										},
									},
									"Recorded. It answers the lines of both accounts.",
								)
							: undefined,
				};
			}
			case "record": {
				const account = guess(suggestion);
				const into =
					setup.funds.find((row) => row.id === suggestion.fundId && row.active)
						?.id ?? fund(bank.accountId);
				const what =
					suggestion.because === "rule"
						? "Rule"
						: suggestion.as === "fee"
							? "Bank fee"
							: suggestion.as === "interest"
								? "Interest"
								: "As last time";
				const into2 = setup.funds.find((row) => row.id === into);
				return {
					text: account
						? `${what}: record to ${account.name}${ending.fund ? ` in ${into2?.name}` : ""}`
						: `${what}: choose the account`,
					why:
						suggestion.because === "rule"
							? `Lines with “${suggestion.rule?.wording}”`
							: suggestion.because === "before"
								? "A line with the same text was recorded there"
								: undefined,
					action:
						account && into && data.access.post
							? act(
									"Record",
									{
										action: "record",
										transactionId: line.id,
										fundId: into,
										entry: { kind: suggestion.as, accountId: account.id },
									},
									"Recorded.",
								)
							: undefined,
				};
			}
			default:
				return { text: "Nothing found: choose" };
		}
	};
	const matched = (line: Line) => {
		const own = data.matches.filter((row) => row.transactionId === line.id);
		const payout = data.payouts.find((row) => row.transactionId === line.id);
		if (!own.length && payout)
			return (
				<RecordLink id={payout.entryId} className="underline">
					Payout of the processor
				</RecordLink>
			);
		const first = own[0];
		if (!first) return null;
		const others = [...new Set(first.other.map((row) => row.accountId))];
		const moved = others.find((id) =>
			figures.banks.some((row) => row.accountId === id),
		);
		return (
			<>
				{first.recorded
					? moved
						? "Transfer, "
						: "Recorded to "
					: "Matched to "}
				<RecordLink id={first.entryId} className="underline">
					{first.recorded && others.length
						? moved
							? name(moved)
							: others.map(name).join(", ")
						: first.reference}
				</RecordLink>
				{" · "}
				<span className="whitespace-nowrap">{first.day}</span>
				{own.length > 1 && ` and ${own.length - 1} more`}
				{first.automatic && (
					<span className="block text-xs text-muted-foreground">
						Automatically: {first.automatic}
					</span>
				)}
			</>
		);
	};
	const toggle = (id: string) => setOpened(opened === id ? "" : id);
	const said = (line: Line) => {
		if (tab === "done") return matched(line);
		if (tab === "pending") return "The bank has not posted it yet";
		if (tab === "aside") {
			const kept = data.transactions.find((row) => row.id === line.candidateId);
			if (isJoined(line))
				return `Automatically: posted by the bank as the line of ${kept?.occurredOn ?? "another day"}`;
			return line.resolution === "duplicate"
				? `A copy of the line of ${kept?.occurredOn ?? "another day"}`
				: line.reason;
		}
		const { text: what, why: because, gap } = offer(line);
		const left = data.matching.active && held.get(line.id);
		const why = [
			because,
			left === "undone" && "a match of it was undone, so it waits for you",
			left === "closed" &&
				"it reaches into a closed or reconciled time, so it waits for you",
			left === "early" && "before automatic recording began",
		]
			.filter(Boolean)
			.join("; ");
		return (
			<span title={why}>
				{what}
				{gap && " "}
				{gap && (
					<strong className="ml-0.5 rounded border border-current px-1 text-xs whitespace-nowrap">
						{gap}
					</strong>
				)}
				{why && (
					<span className="block text-xs text-muted-foreground">{why}</span>
				)}
			</span>
		);
	};
	const quick = (line: Line) => {
		if (!may) return null;
		const small = "min-h-8 rounded-lg border px-2.5 font-medium hover:bg-muted";
		if (tab === "review") {
			const { action } = offer(line);
			return action ? (
				<button
					type="button"
					disabled={change.busy}
					className={`${small} bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50`}
					onClick={action.run}
				>
					{action.label}
				</button>
			) : (
				<button type="button" className={small} onClick={() => toggle(line.id)}>
					{opened === line.id ? "Close" : "Choose"}
				</button>
			);
		}
		if (tab === "pending") return null;
		if (shut(line))
			return (
				<span
					className="text-xs text-muted-foreground"
					title={`The account is reconciled through ${bank.reconciled?.through}. Reopen that reconciliation first.`}
				>
					Reconciled
				</span>
			);
		if (tab === "done" && !matchedIds.has(line.id)) return null;
		const recorded = data.matches.find(
			(row) => row.transactionId === line.id,
		)?.recorded;
		return (
			<button
				type="button"
				disabled={change.busy}
				className={small}
				title={
					tab === "done" && recorded
						? "Reverses the entry that was recorded from this line"
						: undefined
				}
				onClick={() =>
					save(
						tab === "done"
							? { action: "unmatch", transactionId: line.id }
							: { action: "restore", transactionId: line.id },
						"Back under For review.",
					)
				}
			>
				{tab === "done" ? "Undo" : "Put back"}
			</button>
		);
	};
	const lines = data.transactions.filter((row) => row.bankId === bank.id);
	const columns: Col<Line>[] = [
		{
			title: "Date",
			value: (line) => line.occurredOn,
			show: (line) => (
				<span className="whitespace-nowrap tabular-nums">
					{line.occurredOn}
				</span>
			),
			wide: true,
		},
		{
			title: "Description",
			value: (line) => line.description,
			grows: true,
			show: (line) => (
				<div className="min-w-32 py-1">
					<div className="text-xs text-muted-foreground tabular-nums md:hidden">
						{line.occurredOn}
					</div>
					{tab === "review" && may ? (
						<Opener open={opened === line.id} onClick={() => toggle(line.id)}>
							{line.description}
						</Opener>
					) : (
						<span className="[overflow-wrap:anywhere]">{line.description}</span>
					)}
					{line.reference && !line.description.includes(line.reference) && (
						<span className="ml-2 text-xs text-muted-foreground">
							Ref. {line.reference}
						</span>
					)}
					<div className="md:hidden">{said(line)}</div>
				</div>
			),
		},
		...(lines.some(checkOf)
			? [
					{
						title: "Check",
						value: (line: Line) => Number(checkOf(line) ?? 0),
						show: (line: Line) => checkOf(line) ?? "",
						amount: true as const,
						wide: true as const,
					},
				]
			: []),
		{
			title: "Amount",
			value: (line) => line.cents,
			show: (line) => dollars(line.cents),
			amount: true,
		},
		{
			title: {
				review: "Suggestion",
				pending: "State",
				aside: "Why",
				done: "Matched to",
			}[tab],
			value: (line) =>
				tab === "review"
					? (suggestions.get(line.id)?.kind ?? "")
					: (line.reason ?? ""),
			show: (line) => (
				<div className="min-w-64 py-1 [overflow-wrap:anywhere]">
					{said(line)}
				</div>
			),
			wide: true,
		},
		{
			title: "Action",
			value: () => "",
			show: (line) => (
				<div className="text-right whitespace-nowrap">{quick(line)}</div>
			),
			fixed: true,
		},
	];
	const loose = unnumbered(lines);
	const unread = data.exceptions.filter((row) => row.bankId === bank.id);
	return (
		<>
			<PageHeader detail={<FeedState {...props} />}>
				{may && (
					<>
						<QuickButton {...props} bankId={bank.id} />
						<button
							type="button"
							className={button}
							onClick={() => setAsking("rules")}
						>
							Rules{data.rules.length ? ` · ${data.rules.length}` : ""}
						</button>
						<button
							type="button"
							className={button}
							title="For an account without a feed: a line that stands on the statement"
							onClick={() => setAsking("line")}
						>
							Add a line
						</button>
					</>
				)}
			</PageHeader>
			<div className="flex flex-wrap items-end gap-x-7 gap-y-3">
				<BankPicker
					banks={figures.banks}
					bank={bank}
					counts
					pick={(code) => go(tab, code)}
				/>
				<Figures items={bankFigures(bank, may ? open : undefined)} />
			</div>
			<div className="flex flex-wrap items-center gap-x-5 border-b text-sm">
				{(Object.keys(states) as (keyof States)[]).map((key) => (
					<button
						key={key}
						type="button"
						aria-current={tab === key ? "page" : undefined}
						className="-mb-px min-h-9 border-b-2 border-transparent hover:border-current aria-[current]:border-primary aria-[current]:font-semibold"
						onClick={() => go(key)}
					>
						{states[key]}
						{key !== "done" && view[key].length > 0 && (
							<span className="ml-1.5 tabular-nums">{view[key].length}</span>
						)}
					</button>
				))}
				<input
					type="search"
					className="field mb-1 ml-auto min-h-8 w-48 max-sm:w-full"
					aria-label="Search these lines"
					placeholder="Search"
					value={words}
					onChange={(event) => setWords(event.target.value)}
				/>
			</div>
			{tab === "review" && (recent > 0 || !data.matching.active) && (
				<p className="text-sm text-muted-foreground">
					{recent > 0 && (
						<button
							type="button"
							className="underline"
							onClick={() => go("done", bank.code, true)}
						>
							{recent} matched automatically since {since}
						</button>
					)}
					{recent > 0 && !data.matching.active && ". "}
					{!data.matching.active && (
						<button
							type="button"
							className="underline"
							onClick={() => open("banks")}
						>
							Automatic matching is off
						</button>
					)}
				</p>
			)}
			<Said change={change} />
			{tab === "done" && automatic.size > 0 && (
				<fieldset className="flex flex-wrap gap-1.5 text-sm">
					<legend className="sr-only">Show only</legend>
					<button
						type="button"
						aria-pressed={alone}
						className={chip}
						onClick={() => {
							setIds([]);
							setAlone(!alone);
						}}
					>
						Matched automatically
						<span className="ml-1.5 font-semibold tabular-nums">
							{made.length}
						</span>
					</button>
				</fieldset>
			)}
			{tab === "done" && may && chosen.length > 0 && (
				<Toolbar label="Several lines" className="border-0">
					<button
						type="button"
						className={primary}
						disabled={change.busy}
						title="The lines wait under For review again, and are not matched automatically. Entries that were recorded from them are reversed."
						onClick={async () => {
							const done = await save(
								{ action: "undo", transactionIds: chosen },
								`${chosen.length} undone. They are back under For review.`,
							);
							if (done) setIds([]);
						}}
					>
						Undo {chosen.length}
					</button>
					<button
						type="button"
						className="min-h-9 underline"
						onClick={() => setIds([])}
					>
						Choose none
					</button>
				</Toolbar>
			)}
			{unread.length > 0 && tab === "review" && (
				<button
					type="button"
					className="text-left text-sm underline"
					onClick={() => setAsking("unread")}
				>
					{unread.length === 1
						? "1 line of the bank could not be read."
						: `${unread.length} lines of the bank could not be read.`}
				</button>
			)}
			{loose.length > 0 && may && (
				<button
					type="button"
					className="text-left text-sm underline"
					onClick={() => setAsking("numbers")}
				>
					{loose.length === 1
						? "1 line carries a check number only in its description."
						: `${loose.length} lines carry a check number only in their description.`}
				</button>
			)}
			{numbered.length > 0 && (
				<p className="text-sm">
					{numbered.length === 1
						? "1 check number has its own field now."
						: `${numbered.length} check numbers have their own field now.`}{" "}
					<button
						type="button"
						className="underline"
						disabled={change.busy}
						onClick={async () => {
							const done = await change.run(() =>
								saveFinance({
									data: {
										action: "numbers",
										transactionIds: numbered,
										undo: true,
									},
								}),
							);
							if (done) setNumbered([]);
						}}
					>
						Undo
					</button>
				</p>
			)}
			{tab === "review" && counts.length > 1 && (
				<fieldset className="flex flex-wrap gap-1.5 text-sm">
					<legend className="sr-only">Show only</legend>
					{counts.map(({ kind, count }) => (
						<button
							key={kind}
							type="button"
							aria-pressed={filter === kind}
							className={chip}
							onClick={() => {
								setIds([]);
								setOnly(filter === kind ? undefined : kind);
							}}
						>
							{kinds[kind]}
							<span className="ml-1.5 font-semibold tabular-nums">{count}</span>
						</button>
					))}
				</fieldset>
			)}
			{tab === "review" && may && (chosen.length > 0 || choices.length > 0) && (
				<Toolbar label="Several lines" className="border-0">
					{chosen.length ? (
						<>
							<button
								type="button"
								className={primary}
								disabled={!ready.length || change.busy}
								title="Lines with one clear match, which can be several entries, and lines of an equal group. The others need an answer of their own."
								onClick={async () => {
									const done = await save(
										{
											action: "accept",
											items: ready,
										},
										`${ready.length} matched.`,
									);
									if (done) setIds([]);
								}}
							>
								Accept {ready.length} of {chosen.length} chosen
							</button>
							<button
								type="button"
								className={button}
								onClick={() => setAsking("aside")}
							>
								Set aside…
							</button>
							<button
								type="button"
								className="min-h-9 underline"
								onClick={() => setIds([])}
							>
								Choose none
							</button>
						</>
					) : (
						choices.map(({ kind, rows }) => (
							<button
								key={kind}
								type="button"
								className="min-h-9 underline"
								title={
									kind === "clear"
										? "Lines for which one entry leads and no other has the amount on the same day, and lines that one set of entries adds up to"
										: "As many lines as entries have the same amount on the same day"
								}
								onClick={() => setIds(rows.map((row) => row.transactionId))}
							>
								Choose the {rows.length}{" "}
								{kind === "clear"
									? "clear matches"
									: "of the same amount and day"}
							</button>
						))
					)}
				</Toolbar>
			)}
			<Rows
				key={`${bank.id}/${tab}/${filter}/${alone}`}
				label={states[tab]}
				rows={listed}
				id={(line) => line.id}
				columns={columns}
				open={opened}
				onOpen={tab === "review" && may ? setOpened : undefined}
				chosen={
					(tab === "review" || tab === "done") && may
						? {
								ids: chosen,
								change: setIds,
								can: tab === "done" ? undoable : () => true,
								name: (line) => `${line.occurredOn} ${line.description}`,
							}
						: undefined
				}
				detail={
					tab === "review"
						? (line) => (
								<LineWork
									key={line.id}
									{...props}
									data={data}
									bank={bank}
									line={line}
									suggestion={suggestions.get(line.id) ?? { kind: "none" }}
									near={near.get(line.id)}
									save={save}
									fund={fund}
								/>
							)
						: undefined
				}
				empty={
					words
						? "Nothing matches."
						: {
								review: bank.lastLine
									? `All done. The newest line is from ${bank.lastLine}.`
									: "No lines yet. Connect the feed or import a file under Bank accounts and feed.",
								pending: "Nothing is pending at the bank.",
								aside: "Nothing is set aside.",
								done: alone
									? "Nothing was matched automatically."
									: "Nothing is matched yet.",
							}[tab]
				}
			/>
			{asking === "aside" && (
				<FormDialog
					title={`Set ${chosen.length === 1 ? "1 line" : `${chosen.length} lines`} aside`}
					submit="Set aside"
					close={() => setAsking(undefined)}
					save={(fields) =>
						saveDialog(() =>
							saveFinance({
								data: {
									action: "dismiss",
									transactionIds: chosen,
									reason: text(fields, "reason"),
								},
							}),
						)
					}
				>
					<label className="block">
						Reason
						<Hint>
							They count for nothing and can be put back. Nothing is posted.
						</Hint>
						<input name="reason" className={input} required maxLength={240} />
					</label>
				</FormDialog>
			)}
			{asking === "line" && (
				<FormDialog
					title={`Add a line · ${bank.name}`}
					submit="Add line"
					close={() => setAsking(undefined)}
					save={async (fields) => {
						const cents = parseAmount(text(fields, "amount"));
						if (!cents) return "Enter a positive amount.";
						return saveDialog(() =>
							saveFinance({
								data: {
									action: "line",
									bankId: bank.id,
									occurredOn: text(fields, "day"),
									cents: text(fields, "direction") === "out" ? -cents : cents,
									description: text(fields, "description"),
								},
							}),
						);
					}}
				>
					<div className="grid grid-cols-2 gap-3">
						<label>
							Date
							<input
								type="date"
								name="day"
								required
								max={figures.today}
								className={input}
							/>
						</label>
						<label>
							Direction
							<select name="direction" className={input}>
								<option value="out">Money out</option>
								<option value="in">Money in</option>
							</select>
						</label>
					</div>
					<label className="block">
						Amount
						<input
							name="amount"
							inputMode="decimal"
							required
							className={input}
						/>
					</label>
					<label className="block">
						Description, as the bank writes it
						<input
							name="description"
							required
							maxLength={300}
							className={input}
						/>
					</label>
				</FormDialog>
			)}
			{asking === "rules" && (
				<Rules
					data={data}
					name={name}
					setup={setup}
					banks={figures.banks}
					close={() => setAsking(undefined)}
				/>
			)}
			{asking === "numbers" && (
				<FormDialog
					wide
					title="Check numbers in descriptions"
					submit={
						loose.length === 1
							? "Keep this number"
							: `Keep ${loose.length} numbers`
					}
					close={() => setAsking(undefined)}
					save={async () => {
						const transactionIds = loose.map((line) => line.id);
						const error = await saveDialog(() =>
							saveFinance({ data: { action: "numbers", transactionIds } }),
						);
						if (!error) setNumbered(transactionIds);
						return error;
					}}
				>
					<p>
						Each number gets its own field. The description and everything else
						stay as they are.
					</p>
					<Rows
						label="Check numbers in descriptions"
						rows={loose}
						id={(line) => line.id}
						empty=""
						columns={[
							{ title: "Date", value: (line) => line.occurredOn },
							{
								title: "Description",
								value: (line) => line.description,
								grows: true,
							},
							{
								title: "Check",
								value: (line) => Number(saidCheck(line)),
								show: (line) => saidCheck(line),
								amount: true,
							},
							{
								title: "Amount",
								value: (line) => line.cents,
								show: (line) => dollars(line.cents),
								amount: true,
								wide: true,
							},
						]}
					/>
				</FormDialog>
			)}
			{asking === "unread" && (
				<FormDialog
					wide
					title="Lines that could not be read"
					submit={unread.length === 1 ? "I have seen it" : "I have seen them"}
					close={() => setAsking(undefined)}
					save={() =>
						saveDialog(async () => {
							for (const row of unread) {
								const answer = await saveFinance({
									data: { action: "review", exceptionId: row.id },
								});
								if (answer.error) return answer;
							}
							return { error: null };
						})
					}
				>
					<p>They count for nothing. Compare them with the bank’s own list.</p>
					<ul className="divide-y">
						{unread.map((row) => (
							<li key={row.id} className="py-2 [overflow-wrap:anywhere]">
								{row.occurredOn ?? "No date"} ·{" "}
								{row.description || "No description"} ·{" "}
								{row.amount || "No amount"}
								<div className="text-muted-foreground">
									{exceptionReasons[row.reason]}
								</div>
							</li>
						))}
					</ul>
				</FormDialog>
			)}
		</>
	);
}

/** What fills in suggestions. Rules are made from a line. */
function Rules({
	data,
	name,
	setup,
	banks,
	close,
}: {
	data: Finance;
	name: (id: string) => string;
	setup: PageProps["setup"];
	banks: Bank[];
	close: () => void;
}) {
	const save = useDialogSave();
	const change = useChange();
	const [gone, setGone] = useState<string[]>([]);
	return (
		<FormDialog
			wide
			title="Rules for bank lines"
			submit={gone.length ? `Remove ${gone.length}` : "Done"}
			close={close}
			save={async () => {
				for (const ruleId of gone) {
					const error = await save(() =>
						saveFinance({ data: { action: "unrule", ruleId } }),
					);
					if (error) return error;
				}
			}}
		>
			<p className="text-muted-foreground">
				A rule says what lines with a text are. Make one from a line, with “Do
				this from now on”.
			</p>
			<Said change={change} />
			<Rows
				label="Rules"
				rows={data.rules}
				id={(rule) => rule.id}
				empty="No rules yet."
				chosen={{
					ids: gone,
					change: setGone,
					can: () => true,
					name: (rule) => rule.wording,
				}}
				columns={[
					{
						title: "Lines with",
						value: (rule) => rule.wording,
						grows: true,
						show: (rule) => (
							<>
								“{rule.wording}”, money {rule.direction}
								{rule.bankId &&
									`, ${banks.find((row) => row.id === rule.bankId)?.name}`}
							</>
						),
					},
					{ title: "Go to", value: (rule) => name(rule.accountId) },
					{
						title: "How",
						value: (rule) => Number(rule.automatic),
						show: (rule) => (
							<RuleMode
								className="field min-h-8"
								aria-label={`What the rule “${rule.wording}” does`}
								disabled={change.busy || !data.access.post}
								value={rule.automatic ? "automatic" : "suggest"}
								onChange={(event) =>
									void change.run(() =>
										saveFinance({
											data: {
												action: "let-rule",
												ruleId: rule.id,
												automatic: event.target.value === "automatic",
											},
										}),
									)
								}
							/>
						),
					},
					{
						title: "Fund",
						value: (rule) =>
							setup.funds.find((row) => row.id === rule.fundId)?.name ?? "",
						wide: true,
					},
				]}
			/>
		</FormDialog>
	);
}
