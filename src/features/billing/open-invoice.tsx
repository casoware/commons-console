import { formatAmount } from "../accounting/journal";
import { excludedText, HoldButton } from "../payments/hold";
import type { LateCharge } from "../payments/late.server";
import { type bucket, holds, type Reminded } from "../payments/model";
import { LateLines } from "../payments/remove-charge";
import { RecordLink } from "../references/reference";
import { link, Pdf } from "./controls";
import { remindedText } from "./remind";

/** A payment by its kind and reference, without saying "Check" twice. */
export const PaymentLink = ({
	id,
	label,
	reference,
}: {
	id: string;
	label: string;
	reference: string;
}) => {
	const named = reference.toLowerCase().startsWith(label.toLowerCase());
	return (
		<>
			<RecordLink id={id} className="underline">
				{named ? reference : label}
			</RecordLink>
			{!named && ` ${reference}`}
		</>
	);
};
type Row = {
	id: string;
	number: string;
	what: string;
	issued: string;
	cents: number;
	remaining: number;
	parts: {
		position: number;
		late: boolean;
		dueOn: string;
		age: number;
		bucket: ReturnType<typeof bucket>;
		cents: number;
		remaining: number;
	}[];
	charges: Parameters<typeof LateLines>[0]["lines"];
	next: { day: string; cents: number } | null;
	excluded: string | null;
	reminded: Reminded | null;
	hold: { on: string; reason: string } | null;
	former: boolean;
	payments: {
		id: string;
		on: string;
		label: string;
		reference: string;
		cents: number;
	}[];
};
const line = "flex items-baseline gap-3 py-0.5";
const amount = "w-24 shrink-0 text-right tabular-nums";
/**
 * One invoice that is not paid, with everything that made its balance: what was
 * billed, the late charges on it and the payments.
 */
export function OpenInvoice({
	row,
	access,
	standing,
	payer,
}: {
	row: Row;
	access: { correct: boolean; approve: boolean; export: boolean };
	standing: LateCharge[];
	payer?: string;
}) {
	const change = access.correct && access.approve;
	return (
		<article
			aria-label={`Invoice ${row.number}`}
			className="border-l-2 pl-3 [overflow-wrap:anywhere]"
		>
			<header className="flex flex-wrap items-baseline gap-x-3">
				<h3 className="font-medium">
					<RecordLink className={link} id={row.id}>
						{row.number}
					</RecordLink>{" "}
					{row.what}
				</h3>
				<span className="text-muted-foreground">
					issued {row.issued}
					{payer && ` to ${payer}`}
				</span>
				<strong className={`ml-auto ${amount}`}>
					{formatAmount(row.remaining)}
				</strong>
			</header>
			{row.parts
				.filter((part) => !part.late)
				.map((part) => (
					<p key={part.position} className={line}>
						<span className="min-w-0 flex-1">
							Due {part.dueOn}
							{part.remaining > 0 && part.age > 0 && (
								<span className="text-destructive">
									{" "}
									· {part.age === 1 ? "1 day" : `${part.age} days`} late
								</span>
							)}
							{part.remaining === 0
								? " · Paid"
								: part.remaining < part.cents &&
									` · ${formatAmount(part.remaining)} open`}
						</span>
						<span className={amount}>{formatAmount(part.cents)}</span>
					</p>
				))}
			<LateLines
				column
				lines={row.charges}
				standing={standing}
				allowed={change}
			/>
			{row.payments.map((one) => (
				<p key={one.id} className={line}>
					<span className="min-w-0 flex-1">
						{one.on} · <PaymentLink {...one} />
					</span>
					<span className={amount}>−{formatAmount(one.cents)}</span>
				</p>
			))}
			{row.next && (
				<p className="text-muted-foreground">
					Late charge of {formatAmount(row.next.cents)} on {row.next.day}, if
					this stays open
				</p>
			)}
			{row.reminded && (
				<p className="text-muted-foreground">
					Last reminder {remindedText(row.reminded)}
				</p>
			)}
			{row.former && (
				<p className="text-muted-foreground">
					Former owner, so no late charges
				</p>
			)}
			{row.excluded && row.excluded !== "Historical balance" && (
				<p>
					{excludedText(row.excluded)}
					{row.hold && ` since ${row.hold.on} · ${row.hold.reason}`}
				</p>
			)}
			{(change || access.export) && (
				<p className="flex flex-wrap items-center gap-3 pt-1">
					{change && (
						<HoldButton
							id={row.id}
							number={row.number}
							held={!!row.excluded && row.excluded in holds}
						/>
					)}
					{access.export && (
						<Pdf type="current" id={row.id} title="Invoice as of today" />
					)}
				</p>
			)}
		</article>
	);
}
