import { type FormEvent, useState } from "react";
import { formatAmount } from "#/features/accounting/journal";
import { button, input, primary } from "#/features/accounting/style";
import { Correspondence } from "#/features/correspondence/panel";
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
import { chargeKinds, itemCents, reminderChoices, total } from "./model";

export function Invoices({ books, save, deliver }: Screen) {
	const [filter, setFilter] = useState(() =>
		typeof window === "undefined"
			? ""
			: (new URLSearchParams(window.location.search).get("invoice") ?? ""),
	);
	const matches = books.invoices.filter((row) =>
		[
			row.id,
			row.displayNumber,
			row.snapshot.recipient.name,
			row.snapshot.property,
		]
			.join(" ")
			.toLowerCase()
			.includes(filter.trim().toLowerCase()),
	);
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
			<p>
				Outstanding ·{" "}
				{formatAmount(
					total(matches.filter((r) => r.entryId).map((r) => r.remaining)),
				)}
			</p>
			{!matches.length && <p>No matching invoices.</p>}
			{matches.map((row) => {
				const snapshot = row.snapshot;
				const overdue = row.installments.some(
					(item) => item.remaining && item.dueOn < books.access.today,
				);
				const status = row.voidEntryId
					? "Void"
					: !row.entryId
						? "Draft"
						: !row.remaining
							? "Paid"
							: overdue
								? "Overdue"
								: row.remaining < row.totalCents
									? "Partially paid"
									: "Issued";
				return (
					<article key={row.id} className={card}>
						<div className="flex flex-wrap justify-between gap-2 font-semibold">
							<h2>
								{row.displayNumber} · {status}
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
						<Correspondence kind="invoice" id={row.id} />
						<details>
							<summary className="cursor-pointer">
								Items and installments · {formatAmount(row.totalCents)}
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
							{(books.access.export || (!row.entryId && books.access.post)) && (
								<Pdf
									type="invoice"
									id={row.id}
									title={row.entryId ? "Original PDF" : "Preview draft"}
								/>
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
										href={`/api/documents?version=${row.attachmentId}`}
										className={link}
									>
										Attachment
									</a>
								)}
							{!row.entryId && books.access.post && (
								<button
									className={primary}
									type="button"
									onClick={() => save({ action: "issue", id: row.id })}
								>
									Issue {row.displayNumber}
								</button>
							)}
						</div>
						{row.entryId && !row.voidEntryId && (
							<>
								<DeliveryControls
									books={books}
									deliver={deliver}
									target="invoice"
									id={row.id}
									email={snapshot.recipient.email}
									address={snapshot.recipient.address}
								/>
								{books.access.correct && row.remaining === row.totalCents && (
									<Correction action="void" id={row.id} save={save} />
								)}
							</>
						)}
					</article>
				);
			})}
		</>
	);
}

export function NewDraft({ books, save }: Screen) {
	const [keys, setKeys] = useState([0]);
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
				authority: value(fields, `authority-${key}`) || undefined,
			};
		});
		if (
			await save({
				action: "draft",
				id: request,
				draft: {
					payerId: value(fields, "payerId"),
					propertyId: value(fields, "propertyId") || undefined,
					fundId: value(fields, "fundId"),
					issueDate: value(fields, "issueDate"),
					dueDates: dates(fields),
					terms: value(fields, "terms") || undefined,
					attachmentId: value(fields, "attachmentId") || undefined,
					items,
				},
			})
		) {
			setRequest(crypto.randomUUID());
			form.reset();
			setKeys([0]);
		}
	}
	return (
		<form className={card} onSubmit={submit}>
			<h2 className="font-semibold">Numbered draft</h2>
			<div className={grid}>
				<label>
					Bill to
					<select required className={input} name="payerId" defaultValue="">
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
					<select className={input} name="propertyId">
						<option value="">External · no property</option>
						{books.homes.map((row) => (
							<option key={row.propertyId} value={row.propertyId}>
								{row.property}
							</option>
						))}
					</select>
				</label>
				<Fund books={books} />
				<label>
					Issue date
					<input name="issueDate" type="date" className={input} required />
				</label>
				<label>
					Due dates (YYYY-MM-DD, comma separated)
					<input name="due" className={input} required />
				</label>
				<label>
					Terms override
					<textarea name="terms" className={input} maxLength={1500} />
				</label>
				<label>
					Attachment
					<select className={input} name="attachmentId">
						<option value="">No attachment</option>
						{books.evidence.map((row) => (
							<option key={row.id} value={row.id}>
								{row.name} · v{row.version}
							</option>
						))}
					</select>
				</label>
			</div>
			{keys.map((key, index) => (
				<fieldset key={key} className="min-w-0 rounded-lg border p-3">
					<legend>Line {index + 1}</legend>
					<div className={grid}>
						<label>
							Charge type
							<select
								name={`kind-${key}`}
								required
								className={input}
								defaultValue=""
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
							/>
						</label>
						<label>
							Quantity
							<input
								defaultValue="1"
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
							/>
						</label>
						<Account name={`account-${key}`} books={books} />
						{books.access.approve && (
							<label>
								Authority for penalty
								<input
									name={`authority-${key}`}
									maxLength={160}
									className={input}
								/>
							</label>
						)}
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
			))}
			<div className="flex flex-wrap gap-2">
				<button
					className={button}
					type="button"
					disabled={keys.length >= 100}
					onClick={() => setKeys([...keys, keys[keys.length - 1] + 1])}
				>
					Add line
				</button>
				<button type="submit" className={primary}>
					Save draft
				</button>
			</div>
		</form>
	);
}

export function Policies({ books, save }: Screen) {
	const settings = books.settings?.settings;
	return (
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
			</div>
			<button type="submit" className={primary}>
				Save billing settings
			</button>
		</form>
	);
}

export function Runs({ books, save }: Screen) {
	const [request, setRequest] = useState(() => crypto.randomUUID());
	const [seed, setSeed] = useState("");
	const previous = books.runs.find((r) => r.id === seed)?.settings;
	const [skip, setSkip] = useState<string[]>([]);
	return (
		<>
			<form
				className={card}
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
									skip.map((id) => [id, value(fields, id)]),
								),
							},
						})
					)
						setRequest(crypto.randomUUID());
				}}
			>
				<h2 className="font-semibold">Assessment wizard</h2>
				<div className={grid}>
					<label>
						Run type
						<select
							name="kind"
							className={input}
							required
							defaultValue={previous?.kind ?? ""}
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
					<Fund books={books} />
					<Account books={books} />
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
						Active properties · {books.homes.length} · {skip.length} skipped
					</summary>
					{books.homes.map((row) => (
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
			{books.runs.map((row) => {
				const { preview, settings } = row;
				const blocked = preview.rows.some((r) => !r.skip && r.issue);
				return (
					<article key={row.id} className={card}>
						<h2 className="font-semibold">
							{settings.year} · {settings.description} ·{" "}
							{row.issuedAt ? "Issued" : "Saved preview"}
						</h2>
						<p>
							{preview.count} included · {preview.rows.length - preview.count}{" "}
							skipped or unresolved · {formatAmount(preview.total)}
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
								{preview.rows.find((r) => !r.skip && !r.issue)?.recipient?.name}{" "}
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
									{r.skip
										? `Skipped · ${r.skip}`
										: (r.issue ?? `${r.recipient?.name} · ${r.delivery}`)}
								</p>
							))}
						</details>
						{row.issuedAt ? (
							books.access.export && (
								<Pdf type="pack" id={row.id} title="Print mailing pack" />
							)
						) : (
							<>
								<button
									className={button}
									type="button"
									onClick={() => {
										setSeed(row.id);
										setSkip(Object.keys(settings.exclusions));
										window.scrollTo(0, 0);
									}}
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
											<input type="checkbox" required /> I reviewed the roster,
											exceptions and total.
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
			})}
		</>
	);
}
