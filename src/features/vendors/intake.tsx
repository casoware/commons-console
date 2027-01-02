import { type FormEvent, useState } from "react";
import { Actions, useClose } from "#/components/dialog";
import { button, input, primary } from "../accounting/style";
import type { Command, Evidence } from "./input";
import { readDirectory } from "./vendors.functions";
import {
	Amount,
	type Bill,
	type Data,
	dollars,
	field,
	form,
	hint,
	Person,
	row,
	type Save,
	sheet,
	split,
} from "./view";

export function encode(file: File) {
	return new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result).split(",")[1]);
		reader.onerror = reject;
		reader.readAsDataURL(file);
	});
}
type Mode = "vendor" | "reimburse" | "credit" | "edit";
export function Intake({
	data,
	save,
	mode,
	bill,
	message,
	copy,
}: {
	data: Data;
	save: Save;
	mode: Mode;
	bill?: Bill;
	message?: string;
	copy?: Bill;
}) {
	const [source, setSource] = useState(
		message ? "mail" : mode === "edit" ? "keep" : "upload",
	);
	const [mail, setMail] = useState(data.mail);
	const close = useClose();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const credit = mode === "credit";
	const existing = mode === "edit" ? bill : undefined;
	const start = existing ?? copy;
	const frozen = existing?.kind === "credit";
	async function submit(event: FormEvent<HTMLFormElement>) {
		const { submitter } = event.nativeEvent as SubmitEvent;
		const submit = submitter?.getAttribute("value") === "submit" || undefined;
		const d = form(event);
		setError("");
		setBusy(true);
		try {
			const file = d.get("file");
			let evidence: Evidence | undefined;
			if (source === "upload") {
				if (
					typeof file === "string" ||
					!file ||
					file.size > 4500000 ||
					!file.size
				) {
					setError("Choose a nonempty file up to 4.5 MB.");
					return;
				}
				evidence = {
					kind: "upload",
					name: file.name,
					body: await encode(file),
				};
			} else if (source === "mail")
				evidence = { kind: "mail", messageId: field(d, "messageId") };
			const base = {
				cents: dollars(d),
				invoiceNumber: field(d, "invoiceNumber"),
				serviceDate: field(d, "serviceDate"),
				description: field(d, "description"),
			};
			const coded = {
				...base,
				dueDate: field(d, "dueDate") || null,
				accountId: frozen ? existing.accountId : field(d, "accountId"),
				fundId: frozen ? existing.fundId : field(d, "fundId"),
			};
			let change: Command;
			if (existing)
				change = {
					action: "edit",
					...coded,
					id: existing.id,
					revision: existing.revision,
					evidence,
				};
			else if (!evidence) throw new Error();
			else if (credit && bill)
				change = {
					action: "credit",
					...base,
					originalId: bill.id,
					evidence,
					submit,
				};
			else if (mode === "reimburse")
				change = {
					action: "reimburse",
					...coded,
					claimantId: field(d, "claimantId"),
					evidence,
					submit,
				};
			else
				change = {
					action: "draft",
					...coded,
					vendorId: field(d, "vendorId"),
					kind: field(d, "kind") === "expense" ? "expense" : "bill",
					evidence,
					submit,
				};
			if (await save(change)) close();
		} catch {
			setError("Could not save the evidence.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<form className={sheet} onSubmit={submit}>
			{mode === "vendor" && (
				<div className={split}>
					<label>
						Vendor
						<select
							required
							name="vendorId"
							className={input}
							defaultValue={start?.vendorId ?? ""}
						>
							<option value="" disabled>
								Choose an active vendor
							</option>
							{data.list
								.filter((v) => v.active)
								.map((v) => (
									<option key={v.id} value={v.id}>
										{v.displayName} · {v.legalName}
									</option>
								))}
						</select>
					</label>
					<label>
						Record type
						<select name="kind" className={input} defaultValue={start?.kind}>
							<option value="bill">Vendor bill</option>
							<option value="expense">Expense</option>
						</select>
					</label>
				</div>
			)}
			{mode === "reimburse" && (
				<Person
					data={data}
					name="claimantId"
					label="Claimant"
					value={start?.claimantId}
				/>
			)}
			<div className={split}>
				<label>
					Reference or invoice number
					<input
						required
						name="invoiceNumber"
						className={input}
						maxLength={120}
						defaultValue={start?.invoiceNumber}
					/>
				</label>
				<Amount value={start?.cents} />
				<label>
					Service date
					<input
						name="serviceDate"
						required
						type="date"
						className={input}
						defaultValue={start?.serviceDate}
					/>
				</label>
				{!credit && !frozen && (
					<>
						<label>
							Due date
							<input
								name="dueDate"
								type="date"
								className={input}
								defaultValue={start?.dueDate ?? ""}
							/>
						</label>
						<label>
							Expense account
							<select
								required
								className={input}
								name="accountId"
								defaultValue={start?.accountId ?? ""}
							>
								<option value="" disabled>
									Choose account
								</option>
								{data.accounts
									.filter((a) => a.active)
									.map((a) => (
										<option key={a.id} value={a.id}>
											{a.code} · {a.name}
										</option>
									))}
							</select>
						</label>
						<label>
							Fund
							<select
								required
								className={input}
								name="fundId"
								defaultValue={start?.fundId ?? ""}
							>
								<option value="" disabled>
									Choose fund
								</option>
								{data.funds
									.filter((a) => a.active)
									.map((a) => (
										<option key={a.id} value={a.id}>
											{a.code} · {a.name}
										</option>
									))}
							</select>
						</label>
					</>
				)}
			</div>
			<label>
				Description
				<textarea
					required
					className={input}
					name="description"
					defaultValue={start?.description}
					maxLength={5000}
				/>
			</label>
			<label>
				Evidence
				<select
					className={input}
					value={source}
					onChange={(e) => setSource(e.target.value)}
				>
					{existing && <option value="keep">Keep original evidence</option>}
					<option value="upload">Upload file</option>
					<option value="mail">Link received message</option>
				</select>
			</label>
			{source === "upload" && (
				<label>
					File up to 4.5 MB
					<input className={input} required type="file" name="file" />
				</label>
			)}
			{source === "mail" && (
				<>
					<div className={row}>
						<label className="min-w-0 flex-1">
							Subject or sender
							<input name="search" className={input} maxLength={100} />
						</label>
						<button
							type="button"
							className={button}
							onClick={async (e) => {
								const element = e.currentTarget.form;
								if (!element) return;
								try {
									setMail(
										(
											await readDirectory({
												data: {
													mail: true,
													search: field(new FormData(element), "search"),
												},
											})
										).mail,
									);
								} catch {
									setError("Could not search mail.");
								}
							}}
						>
							Find messages
						</button>
					</div>
					<label>
						Received message
						<select
							className={input}
							name="messageId"
							required
							defaultValue={message ?? ""}
						>
							<option value="" disabled>
								Choose from matches
							</option>
							{mail.map((m) => (
								<option key={m.id} value={m.id}>
									{m.receivedAt.toLocaleDateString()} · {m.sender} · {m.subject}
								</option>
							))}
						</select>
					</label>
					<p className={hint}>
						Readers still need access to the original mailbox. A linked message
						never initiates payment.
					</p>
				</>
			)}
			{error && <p role="alert">{error}</p>}
			<Actions>
				{existing ? (
					<button type="submit" className={primary} disabled={busy}>
						Save changes
					</button>
				) : (
					<>
						<button
							type="submit"
							value="submit"
							className={`${primary} order-last`}
							disabled={busy}
						>
							Submit for review
						</button>
						<button type="submit" className={button} disabled={busy}>
							{credit ? "Draft credit" : "Save draft"}
						</button>
					</>
				)}
			</Actions>
		</form>
	);
}
