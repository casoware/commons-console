import { type FormEvent, useRef, useState } from "react";
import { type Column, Listing } from "#/components/listing";
import { formatAmount } from "#/features/accounting/journal";
import { button, input, primary } from "#/features/accounting/style";
import { Correspondence } from "#/features/correspondence/panel";
import { EvidenceField } from "#/features/documents/evidence-field";
import { LateLines } from "#/features/payments/remove-charge";
import { finder } from "#/features/properties/address";
import { fileOf, nameOf } from "#/features/references/names";
import { RecordLink } from "#/features/references/reference";
import {
	Account,
	amount,
	Correction,
	card,
	DeliveryControls,
	dates,
	Fund,
	grid,
	link,
	localMoney,
	Pdf,
	type Screen,
	value,
} from "./controls";
import { CycleRules } from "./cycles-view";
import {
	chargeKinds,
	itemCents,
	lateOrders,
	reminderChoices,
	total,
} from "./model";
import { DeliveryProgress, SendInvoices } from "./send-view";

type Invoice = Screen["books"]["invoices"][number];
const invoiceId = (row: Invoice) => row.id;
const dueOn = (row: Invoice) =>
	row.parts.find((item) => item.remaining)?.dueOn ??
	row.installments.at(-1)?.dueOn ??
	"";

export function Invoices({ books, save, deliver }: Screen) {
	const [filter, setFilter] = useState("");
	const found = finder(filter);
	const [voided, setVoided] = useState(false);
	const hidden = books.invoices.filter((row) => row.voidEntryId).length;
	const matches = books.invoices.filter(
		(row) =>
			(voided || !row.voidEntryId) &&
			(found(row.snapshot.recipient.name, row.snapshot.property) ||
				[
					nameOf(row.id),
					row.displayNumber,
					row.snapshot.recipient.name,
					row.snapshot.property,
				]
					.join(" ")
					.toLowerCase()
					.includes(filter.trim().toLowerCase())),
	);
	const [picked, setPicked] = useState<string[]>([]);
	const [editing, setEditing] = useState("");
	const { today } = books.access;
	const merged = new Set(
		books.invoices.flatMap((row) =>
			row.charges.flatMap((charge) => charge.carriedFrom ?? []),
		),
	);
	const voids = new Map(books.voids.map((row) => [row.id, row]));
	const statusOf = (row: Invoice) =>
		row.voidEntryId
			? merged.has(row.id)
				? "Merged"
				: "Void"
			: !row.entryId
				? "Draft"
				: !row.remaining
					? "Paid"
					: row.parts.some((item) => item.remaining && item.dueOn < today)
						? "Overdue"
						: row.remaining < row.billedCents
							? "Partially paid"
							: "Issued";
	const state = useRef(statusOf);
	state.current = statusOf;
	const [columns] = useState((): Column<Invoice>[] => [
		{ title: "Number", value: (r) => r.displayNumber, opens: true },
		{ title: "Home", value: (r) => r.snapshot.property ?? "" },
		{
			title: "Recipient",
			value: (r) => r.snapshot.recipient.name,
			wide: true,
		},
		{ title: "Status", value: (r) => state.current(r), wide: true },
		{ title: "Due", value: dueOn, wide: true },
		{
			title: "Balance",
			value: (r) => r.remaining,
			show: (r) => formatAmount(r.remaining),
			amount: true,
		},
	]);
	const unsent = books.undelivered.filter((row) =>
		matches.some((match) => match.id === row.id),
	);
	const chosen = unsent.filter((row) => picked.includes(row.id));
	return (
		<>
			<label className="block max-w-md">
				Find by number, property or recipient
				<input
					type="search"
					className={input}
					value={filter}
					onChange={(event) => setFilter(event.target.value)}
				/>
			</label>
			{hidden > 0 && (
				<label className="block">
					<input
						type="checkbox"
						checked={voided}
						onChange={(event) => setVoided(event.target.checked)}
					/>{" "}
					Show voided invoices · {hidden}
				</label>
			)}
			<p>
				Outstanding ·{" "}
				{formatAmount(
					total(matches.filter((r) => r.entryId).map((r) => r.remaining)),
				)}
			</p>
			<DeliveryProgress books={books} />
			{books.access.send && !!unsent.length && (
				<div className="space-y-3">
					<button
						type="button"
						className={button}
						onClick={() =>
							setPicked(chosen.length ? [] : unsent.map((row) => row.id))
						}
					>
						{chosen.length
							? "Clear selection"
							: `Select ${unsent.length} unsent`}
					</button>
					<SendInvoices books={books} save={save} rows={chosen} />
				</div>
			)}
			<Listing
				label="Invoices"
				rows={matches}
				all={books.invoices}
				columns={columns}
				id={invoiceId}
				empty="No matching invoices."
				pick={
					books.access.send && unsent.length
						? {
								ids: picked,
								change: setPicked,
								can: (row) => unsent.some((item) => item.id === row.id),
								name: (row) => row.displayNumber,
							}
						: undefined
				}
				detail={(row) => {
					const snapshot = row.snapshot;
					const undone = voids.get(row.id);
					return (
						<article key={row.id} className={card}>
							<div className="flex flex-wrap justify-between gap-2 font-semibold">
								<h2>
									{row.displayNumber} · {statusOf(row)}
								</h2>
								<span className="tabular-nums">
									{row.entryId ? "Balance" : "Draft total"}{" "}
									{formatAmount(row.remaining)}
								</span>
							</div>
							<p>
								{snapshot.recipient.name} ·{" "}
								{snapshot.property ?? "External recipient"} · {row.issueDate}
							</p>
							{undone && (
								<p>
									{statusOf(row) === "Merged" ? "Merged" : "Voided"} on{" "}
									{undone.day}
									{undone.by && ` by ${undone.by}`} · {undone.reason}
									{row.voidEntryId && (
										<>
											{" "}
											·{" "}
											<RecordLink className={link} id={row.voidEntryId}>
												Reversal
											</RecordLink>
										</>
									)}
								</p>
							)}
							<LateLines
								lines={row.charges}
								standing={row.voidEntryId ? [] : books.lateCharges}
								allowed={books.access.correct && books.access.approve}
							/>
							{unsent.some((item) => item.id === row.id) && <p>Not sent yet</p>}
							<Correspondence kind="invoice" id={row.id} />
							<details>
								<summary className="cursor-pointer">
									Items and installments · {formatAmount(row.totalCents)}
									{row.billedCents > row.totalCents &&
										` · with late charges ${formatAmount(row.billedCents)}`}
								</summary>
								{row.items
									.map((item, position) => ({ item, position }))
									.map(({ item, position }) => (
										<p key={`${position}-${item.description}`}>
											{item.quantity / 1000} × {formatAmount(item.unitCents)} ·{" "}
											{item.description} · {formatAmount(itemCents(item))}
										</p>
									))}
								{row.installments.map((part) => (
									<p key={part.dueOn}>
										Due {part.dueOn} · {formatAmount(part.cents)} ·{" "}
										{formatAmount(row.voidEntryId ? 0 : part.remaining)} open
									</p>
								))}
								<p>{snapshot.terms}</p>
							</details>
							<div className="flex flex-wrap items-center gap-3">
								{(books.access.export ||
									(!row.entryId && books.access.post)) && (
									<Pdf
										type="invoice"
										id={row.id}
										title={row.entryId ? "Original PDF" : "Preview draft"}
									/>
								)}
								{row.entryId && !row.voidEntryId && books.access.export && (
									<Pdf type="current" id={row.id} title="Current PDF" />
								)}
								{row.propertyId &&
									row.entryId &&
									!row.voidEntryId &&
									books.access.export && (
										<Pdf
											type="statement"
											id={row.propertyId}
											title="Property statement"
										/>
									)}
								{row.attachmentId &&
									books.evidence.some((r) => r.id === row.attachmentId) && (
										<a
											href={fileOf("documents", row.attachmentId)}
											className={link}
										>
											Attachment
										</a>
									)}
								{row.revision && books.access.post && (
									<>
										<button
											className={primary}
											type="button"
											onClick={() =>
												save({
													action: "issue",
													id: row.id,
													revision: row.revision,
												})
											}
										>
											Issue {row.displayNumber}
										</button>
										<button
											className={button}
											type="button"
											aria-expanded={editing === row.id}
											onClick={() =>
												setEditing(editing === row.id ? "" : row.id)
											}
										>
											{editing === row.id ? "Close editor" : "Edit draft"}
										</button>
									</>
								)}
							</div>
							{row.revision && books.access.post && (
								<>
									{editing === row.id && (
										<DraftForm
											key={row.revision}
											books={books}
											save={save}
											current={row}
											done={() => setEditing("")}
										/>
									)}
									<details>
										<summary className="cursor-pointer font-medium">
											Discard draft
										</summary>
										<form
											className="mt-2 space-y-2"
											onSubmit={(event) => {
												event.preventDefault();
												void save({
													action: "discard",
													id: row.id,
													revision: row.revision,
												});
											}}
										>
											<label className="flex items-center gap-2">
												<input type="checkbox" required /> Remove this draft.
												Its number is not reused.
											</label>
											<button type="submit" className={button}>
												Discard {row.displayNumber}
											</button>
										</form>
									</details>
								</>
							)}
							{row.entryId && !row.voidEntryId && (
								<>
									<DeliveryControls
										books={books}
										deliver={deliver}
										target="invoice"
										id={row.id}
										email={snapshot.recipient.email}
										address={snapshot.recipient.address}
										atHome={snapshot.recipient.atHome}
									/>
									{books.access.correct &&
										row.remaining === row.billedCents && (
											<Correction action="void" id={row.id} save={save} />
										)}
								</>
							)}
						</article>
					);
				}}
			/>
		</>
	);
}

export function NewDraft({ books, save }: Screen) {
	return <DraftForm books={books} save={save} />;
}

function DraftForm({
	books,
	save,
	current,
	done,
}: Pick<Screen, "books" | "save"> & {
	current?: Screen["books"]["invoices"][number];
	done?: () => void;
}) {
	const [keys, setKeys] = useState(() =>
		current ? current.items.map((_, index) => index) : [0],
	);
	const snapshot = current?.snapshot;
	// A new line must not reuse the key of a saved line that was removed.
	const next = Math.max(...keys, (current?.items.length ?? 0) - 1) + 1;
	const [request, setRequest] = useState(() => crypto.randomUUID());
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = event.currentTarget;
		const fields = new FormData(form);
		const items = keys.map((key) => {
			const quantity = value(fields, `quantity-${key}`);
			const parts = quantity.split(".");
			return {
				quantity: /^\d+(?:\.\d{1,3})?$/.test(quantity)
					? Number(parts[0]) * 1000 + Number((parts[1] ?? "").padEnd(3, "0"))
					: 0,
				kind: value(fields, `kind-${key}`),
				description: value(fields, `description-${key}`),
				unitCents: amount(fields, `rate-${key}`),
				accountId: value(fields, `account-${key}`),
				note: value(fields, `note-${key}`) || undefined,
			};
		});
		const draft = {
			payerId: value(fields, "payerId"),
			propertyId: value(fields, "propertyId") || undefined,
			fundId: value(fields, "fundId"),
			issueDate: value(fields, "issueDate"),
			dueDates: dates(fields),
			terms: value(fields, "terms") || undefined,
			attachmentId: value(fields, "attachmentId") || undefined,
			items,
		};
		if (current) {
			if (
				await save({
					action: "edit",
					id: current.id,
					revision: current.revision,
					draft,
				})
			)
				done?.();
			return;
		}
		if (await save({ action: "draft", id: request, draft })) {
			setRequest(crypto.randomUUID());
			form.reset();
			setKeys([0]);
		}
	}
	return (
		<form className={card} onSubmit={submit}>
			<h2 className="font-semibold">
				{current ? `Edit ${current.displayNumber}` : "Numbered draft"}
			</h2>
			<div className={grid}>
				<label>
					Bill to
					<select
						required
						className={input}
						name="payerId"
						defaultValue={current?.payerId ?? ""}
					>
						<option value="">Choose person or entity</option>
						{books.people.map((row) => (
							<option key={row.id} value={row.id}>
								{row.name}
							</option>
						))}
					</select>
				</label>
				<label>
					Property
					<select
						className={input}
						name="propertyId"
						defaultValue={current?.propertyId ?? ""}
					>
						<option value="">External · no property</option>
						{current?.propertyId &&
							!books.homes.some((h) => h.propertyId === current.propertyId) && (
								<option value={current.propertyId}>
									{snapshot?.property} · not active
								</option>
							)}
						{books.homes.map((row) => (
							<option key={row.propertyId} value={row.propertyId}>
								{row.property}
							</option>
						))}
					</select>
				</label>
				<Fund books={books} defaultValue={current?.fundId} />
				<label>
					Issue date
					<input
						name="issueDate"
						type="date"
						className={input}
						required
						defaultValue={current?.issueDate}
					/>
				</label>
				<label>
					Due dates (YYYY-MM-DD, comma separated)
					<input
						name="due"
						className={input}
						required
						defaultValue={current?.installments
							.map((part) => part.dueOn)
							.join(", ")}
					/>
				</label>
				<label>
					Terms override
					<textarea
						name="terms"
						className={input}
						maxLength={1500}
						defaultValue={
							snapshot && snapshot.terms !== snapshot.policy.terms
								? snapshot.terms
								: ""
						}
					/>
				</label>
				<EvidenceField
					kind="invoice"
					label="Attachment"
					name="attachmentId"
					empty="No attachment"
					options={books.evidence}
					earlier={
						current?.attachmentId
							? {
									id: current.attachmentId,
									label: "Current attachment · you cannot open it",
								}
							: undefined
					}
					value={current?.attachmentId ?? ""}
					className={input}
				/>
			</div>
			{keys.map((key, index) => {
				const item = current?.items[key];
				return (
					<fieldset key={key} className="min-w-0 rounded-lg border p-3">
						<legend>Line {index + 1}</legend>
						<div className={grid}>
							<label>
								Charge type
								<select
									name={`kind-${key}`}
									required
									className={input}
									defaultValue={item?.kind ?? ""}
								>
									<option value="">Choose type</option>
									{Object.entries(chargeKinds)
										.filter(
											([id]) =>
												id !== "annual" &&
												id !== "special" &&
												(id !== "penalty" || books.access.approve),
										)
										.map(([id, label]) => (
											<option key={id} value={id}>
												{label}
											</option>
										))}
								</select>
							</label>
							<label>
								Description
								<input
									required
									maxLength={160}
									className={input}
									name={`description-${key}`}
									defaultValue={item?.description}
								/>
							</label>
							<label>
								Quantity
								<input
									defaultValue={item ? item.quantity / 1000 : "1"}
									required
									inputMode="decimal"
									className={input}
									name={`quantity-${key}`}
								/>
							</label>
							<label>
								Rate (USD)
								<input
									required
									inputMode="decimal"
									className={input}
									name={`rate-${key}`}
									defaultValue={item && localMoney(item.unitCents)}
								/>
							</label>
							<Account
								name={`account-${key}`}
								books={books}
								defaultValue={item?.accountId}
							/>
							<label>
								Note (optional)
								<input
									name={`note-${key}`}
									defaultValue={item?.note}
									maxLength={300}
									title="For the records. It does not print on the invoice."
									className={input}
								/>
							</label>
						</div>
						{keys.length > 1 && (
							<button
								type="button"
								className={button}
								onClick={() => setKeys(keys.filter((k) => k !== key))}
							>
								Remove line
							</button>
						)}
					</fieldset>
				);
			})}
			<div className="flex flex-wrap gap-2">
				<button
					className={button}
					type="button"
					disabled={keys.length >= 100}
					onClick={() => setKeys([...keys, next])}
				>
					Add line
				</button>
				<button type="submit" className={primary}>
					{current ? "Save changes" : "Save draft"}
				</button>
			</div>
		</form>
	);
}

export function Policies({ books, save }: Screen) {
	const settings = books.settings?.settings;
	return (
		<>
			<form
				className={card}
				key={books.settings?.revision}
				onSubmit={(event) => {
					event.preventDefault();
					const fields = new FormData(event.currentTarget);
					void save({
						action: "policy",
						revision: books.settings?.revision ?? 0,
						policy: {
							title: value(fields, "title"),
							prefix: value(fields, "prefix"),
							terms: value(fields, "terms"),
							instructions: value(fields, "instructions"),
							partial: value(fields, "partial") === "yes",
							order: value(fields, "order"),
							late: value(fields, "late"),
						},
					});
				}}
			>
				<h2 className="font-semibold">Billing settings</h2>
				<div className={grid}>
					<label>
						Invoice title
						<input
							className={input}
							name="title"
							required
							maxLength={160}
							defaultValue={settings?.title}
						/>
					</label>
					<label>
						Number prefix
						<input
							name="prefix"
							className={input}
							required
							maxLength={16}
							defaultValue={settings?.prefix}
						/>
					</label>
					<label>
						Payment terms
						<textarea
							className={input}
							name="terms"
							maxLength={1500}
							required
							defaultValue={settings?.terms}
						/>
					</label>
					<label>
						Payment instructions
						<textarea
							className={input}
							name="instructions"
							maxLength={1500}
							required
							defaultValue={settings?.instructions}
						/>
					</label>
					<label>
						Partial installments
						<select
							required
							className={input}
							name="partial"
							defaultValue={settings ? (settings.partial ? "yes" : "no") : ""}
						>
							<option value="">Choose policy</option>
							<option value="yes">Allow</option>
							<option value="no">Require full installments</option>
						</select>
					</label>
					<label>
						Allocation priority
						<select
							required
							className={input}
							name="order"
							defaultValue={settings?.order ?? ""}
						>
							<option value="">Choose order</option>
							<option value="oldest">Earliest due first</option>
							<option value="listed">Selected invoice order</option>
						</select>
					</label>
					<label>
						Late charges in that order
						<select
							className={input}
							name="late"
							defaultValue={settings?.late ?? "dated"}
						>
							{Object.entries(lateOrders).map(([id, label]) => (
								<option key={id} value={id}>
									{label}
								</option>
							))}
						</select>
					</label>
				</div>
				<button type="submit" className={primary}>
					Save billing settings
				</button>
			</form>
			<CycleRules allowed={books.access.correct} />
		</>
	);
}

type Run = Screen["books"]["runs"][number];
const runId = (row: Run) => row.id;
const runColumns: Column<Run>[] = [
	{ title: "Year", value: (r) => r.settings.year },
	{ title: "Run", value: (r) => r.settings.description, opens: true },
	{
		title: "State",
		value: (r) => (r.issuedAt ? "Issued" : "Saved preview"),
		wide: true,
	},
	{
		title: "Homes",
		value: (r) => r.preview.count,
		amount: true,
		wide: true,
	},
	{
		title: "Total",
		value: (r) => r.preview.total,
		show: (r) => formatAmount(r.preview.total),
		amount: true,
	},
];
export function Runs({ books, save }: Screen) {
	const [request, setRequest] = useState(() => crypto.randomUUID());
	const [seed, setSeed] = useState("");
	const previous = books.runs.find((r) => r.id === seed)?.settings;
	const [skip, setSkip] = useState<string[]>([]);
	const [target, setTarget] = useState({ kind: "", year: "" });
	const seedFrom = (row: (typeof books.runs)[number], skipped: string[]) => {
		setSeed(row.id);
		setRequest(crypto.randomUUID());
		setSkip(skipped);
		setTarget({
			kind: row.settings.kind,
			year: String(row.settings.year),
		});
		window.scrollTo(0, 0);
	};
	const billedFor = (year: number) =>
		new Map(
			books.invoices
				.filter((row) => row.annualYear === year && !row.voidEntryId)
				.map((row) => [row.propertyId, row.displayNumber]),
		);
	const billed =
		target.kind === "annual" ? billedFor(Number(target.year)) : new Map();
	const open = books.homes.filter((row) => !billed.has(row.propertyId));
	const skipped = open.filter((row) => skip.includes(row.propertyId)).length;
	return (
		<>
			<details open={!!seed} key={`wizard ${seed}`}>
				<summary className="cursor-pointer font-semibold">
					Assessment wizard
				</summary>
				<form
					className="space-y-3 pt-3"
					key={seed}
					onSubmit={async (event) => {
						event.preventDefault();
						const fields = new FormData(event.currentTarget);
						if (
							await save({
								action: "run",
								id: request,
								run: {
									kind: value(fields, "kind"),
									year: Number(value(fields, "year")),
									description: value(fields, "description"),
									expected: Number(value(fields, "expected")),
									amount: amount(fields, "amount"),
									issueDate: value(fields, "issue"),
									dueDates: dates(fields),
									accountId: value(fields, "accountId"),
									fundId: value(fields, "fundId"),
									delivery: value(fields, "delivery"),
									reminders: value(fields, "reminders"),
									exclusions: Object.fromEntries(
										skip
											.filter((id) => !billed.has(id))
											.map((id) => [id, value(fields, id)]),
									),
								},
							})
						)
							setRequest(crypto.randomUUID());
					}}
				>
					<div className={grid}>
						<label>
							Run type
							<select
								name="kind"
								className={input}
								required
								defaultValue={previous?.kind ?? ""}
								onChange={(event) =>
									setTarget({ ...target, kind: event.target.value })
								}
							>
								<option value="">Choose type</option>
								<option value="annual">Annual</option>
								<option value="special">Special</option>
							</select>
						</label>
						<label>
							Assessment year
							<input
								className={input}
								name="year"
								required
								type="number"
								min="1000"
								max="9999"
								defaultValue={previous?.year}
								onChange={(event) =>
									setTarget({ ...target, year: event.target.value })
								}
							/>
						</label>
						<label>
							Description
							<input
								className={input}
								name="description"
								required
								maxLength={160}
								defaultValue={previous?.description}
							/>
						</label>
						<label>
							Amount per property (USD)
							<input
								className={input}
								inputMode="decimal"
								name="amount"
								required
								defaultValue={
									previous
										? localMoney(previous.amount)
										: books.access.defaultAmount
											? localMoney(books.access.defaultAmount)
											: ""
								}
							/>
						</label>
						<label>
							Issue date
							<input
								type="date"
								className={input}
								name="issue"
								required
								defaultValue={previous?.issueDate ?? books.access.issue ?? ""}
							/>
						</label>
						<label>
							Due dates (YYYY-MM-DD, comma separated)
							<input
								className={input}
								name="due"
								required
								defaultValue={
									previous?.dueDates.join(", ") ?? books.access.due ?? ""
								}
							/>
						</label>
						<Fund books={books} defaultValue={previous?.fundId} />
						<Account books={books} defaultValue={previous?.accountId} />
						<label>
							Delivery
							<select
								required
								name="delivery"
								className={input}
								defaultValue={previous?.delivery ?? ""}
							>
								<option value="">Choose delivery</option>
								<option value="preference">Contact preference</option>
								<option value="email">Email</option>
								<option value="postal">Postal</option>
							</select>
						</label>
						<label>
							Reminder policy
							<select
								name="reminders"
								className={input}
								required
								defaultValue={previous?.reminders ?? ""}
							>
								<option value="">Choose reminders</option>
								{Object.entries(reminderChoices).map(([id, label]) => (
									<option key={id} value={id}>
										{label}
									</option>
								))}
							</select>
						</label>
						<label>
							Expected active properties
							<input
								type="number"
								min="1"
								className={input}
								name="expected"
								required
								defaultValue={previous?.expected}
							/>
						</label>
					</div>
					<details>
						<summary className="cursor-pointer">
							Active properties · {books.homes.length} ·{" "}
							{!!billed.size &&
								`${books.homes.length - open.length} already billed · `}
							{open.length - skipped} to bill · {skipped} skipped
						</summary>
						{books.homes
							.filter((row) => billed.has(row.propertyId))
							.map((row) => (
								<p className="border-t py-2" key={row.propertyId}>
									{row.property} · Already billed · {billed.get(row.propertyId)}
								</p>
							))}
						{open.map((row) => (
							<div className="border-t py-2" key={row.propertyId}>
								<label className="flex gap-2">
									<input
										type="checkbox"
										checked={!skip.includes(row.propertyId)}
										onChange={(event) =>
											setSkip(
												event.target.checked
													? skip.filter((id) => id !== row.propertyId)
													: [...skip, row.propertyId],
											)
										}
									/>
									{row.property} ·{" "}
									{row.recipient?.name ?? "Missing primary recipient"}
									{previous?.exclusions[row.propertyId] &&
										!skip.includes(row.propertyId) &&
										` · Skipped before · ${previous.exclusions[row.propertyId]}`}
								</label>
								{skip.includes(row.propertyId) && (
									<label>
										Skip reason
										<input
											name={row.propertyId}
											required
											className={input}
											maxLength={160}
											defaultValue={previous?.exclusions[row.propertyId]}
										/>
									</label>
								)}
							</div>
						))}
					</details>
					<button type="submit" className={primary}>
						Save and preview
					</button>
				</form>
			</details>
			<Listing
				label="Assessment runs"
				rows={books.runs}
				columns={runColumns}
				id={runId}
				empty="No assessment runs yet."
				detail={(row) => {
					const { preview, settings } = row;
					const blocked = preview.rows.some((r) => !r.skip && r.issue);
					const already = preview.rows.filter((r) => r.billed).length;
					const covered = billedFor(settings.year);
					const newest = books.runs.find(
						(r) =>
							r.issuedAt &&
							r.settings.kind === "annual" &&
							r.settings.year === settings.year,
					);
					const missed =
						newest === row
							? books.homes.filter((h) => !covered.has(h.propertyId)).length
							: 0;
					return (
						<article key={row.id} className={card}>
							<h2 className="font-semibold">
								{settings.year} · {settings.description} ·{" "}
								{row.issuedAt ? "Issued" : "Saved preview"}
							</h2>
							<p>
								{preview.count} included ·{" "}
								{!!already && `${already} already billed · `}
								{preview.rows.length - preview.count - already} skipped or
								unresolved · {formatAmount(preview.total)}
							</p>
							<p>
								Expected {settings.expected} · Active {preview.rows.length} ·
								Difference {preview.rows.length - settings.expected}
							</p>
							<details>
								<summary className="cursor-pointer">
									Sample invoice · {formatAmount(settings.amount)}
								</summary>
								<p>
									{
										preview.rows.find((r) => !r.skip && !r.issue)?.recipient
											?.name
									}{" "}
									· {settings.description}
								</p>
								{preview.installments.map((part) => (
									<p key={part.dueOn}>
										{part.dueOn} · {formatAmount(part.cents)}
									</p>
								))}
								<p>
									{settings.delivery} ·{" "}
									{reminderChoices[settings.reminders] ?? settings.reminders}
								</p>
							</details>
							<details>
								<summary className="cursor-pointer">
									Review recipients and exceptions
								</summary>
								{preview.rows.map((r) => (
									<p key={r.propertyId}>
										{r.property} ·{" "}
										{r.billed
											? `Already billed · ${r.billed}`
											: r.skip
												? `Skipped · ${r.skip}`
												: (r.issue ?? `${r.recipient?.name} · ${r.delivery}`)}
									</p>
								))}
							</details>
							{row.issuedAt ? (
								<>
									<DeliveryProgress books={books} runId={row.id} />
									<SendInvoices
										books={books}
										save={save}
										runId={row.id}
										rows={books.undelivered.filter((r) => r.runId === row.id)}
									/>
									<div className="flex flex-wrap items-center gap-3">
										{books.access.export && (
											<Pdf type="pack" id={row.id} title="Print mailing pack" />
										)}
										{!!missed && (
											<button
												type="button"
												className={button}
												onClick={() => seedFrom(row, [])}
											>
												Bill {missed} missed{" "}
												{missed === 1 ? "property" : "properties"}
											</button>
										)}
									</div>
								</>
							) : (
								<>
									<button
										className={button}
										type="button"
										onClick={() =>
											seedFrom(row, Object.keys(settings.exclusions))
										}
									>
										Revise in new preview
									</button>
									{blocked ? (
										<p>Resolve or skip missing recipients.</p>
									) : (
										<form
											className="space-y-2"
											onSubmit={(event) => {
												event.preventDefault();
												void save({
													action: "issueRun",
													id: row.id,
													fingerprint: preview.fingerprint,
												});
											}}
										>
											<label className="flex items-center gap-2">
												<input type="checkbox" required /> I reviewed the
												roster, exceptions and total.
											</label>
											<button
												className={primary}
												type="submit"
												disabled={!preview.count}
											>
												Issue {preview.count} invoices
											</button>
											<p>
												Issuing posts receivables. Delivery and collection are
												separate.
											</p>
										</form>
									)}
								</>
							)}
						</article>
					);
				}}
			/>
		</>
	);
}
