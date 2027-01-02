import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Actions } from "#/components/dialog";
import { input, primary } from "../accounting/style";
import { type Options, options, type Result } from "../migration/history-model";
import { runHistory } from "../migration/migration.functions";
import { type Act, Agreement, Rehearsal } from "../migration/rehearsal";
import { type Basis, transferKinds } from "./model";
import { grid, small, value } from "./view";

const fields = [
	"street",
	"recorded",
	"deedDate",
	"closed",
	"grantor",
	"grantee",
	"price",
	"instrument",
	"book",
	"memo",
] as const;
const cell = (text: string) => `"${text.replaceAll('"', '""')}"`;

// One transfer typed in from a paper deed. It becomes a file of one row, so it
// is rehearsed, applied, dated to its source and undone like an imported one.
export function TypedTransfer({ id, street }: { id: string; street: string }) {
	const client = useQueryClient();
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState("");
	const [preview, setPreview] = useState<{
		options: Options;
		result: Result;
	}>();
	const act: Act = async (action) => {
		setBusy(true);
		setNotice("");
		try {
			const { result, error } = await runHistory({ data: action });
			if (error) {
				setNotice(error);
				return null;
			}
			if (action.kind === "apply") {
				setNotice("Transfer recorded. You can undo it under Migration.");
				await client.invalidateQueries({ queryKey: ["ownership"] });
			}
			return result;
		} catch {
			setNotice(
				"No answer from the server. Try the same step again: a transfer is recorded only once.",
			);
			return null;
		} finally {
			setBusy(false);
		}
	};
	async function check(d: FormData) {
		setPreview(undefined);
		setNotice("");
		if (!["recorded", "deedDate", "closed"].some((name) => value(d, name)))
			return setNotice("Enter the recording, deed or closing date.");
		const row = fields.map((name) =>
			cell(
				name === "street"
					? street
					: value(d, name).replace(/\s*\n\s*/g, name === "memo" ? " " : "; "),
			),
		);
		const file = `${fields.join(",")}\n${row.join(",")}\n`;
		setBusy(true);
		let sourceId: string;
		try {
			const response = await fetch("/api/migration-source", {
				method: "POST",
				body: new Blob([file], { type: "text/csv" }),
				headers: {
					"X-File-Name": encodeURIComponent("typed-transfer.csv"),
					"X-Label": encodeURIComponent(`Typed in for ${street}`.slice(0, 120)),
					"X-Kind": "csv",
				},
			});
			if (!response.ok) throw new Error();
			sourceId = (await response.json()).id;
		} catch {
			setBusy(false);
			return setNotice("Could not save the transfer. Check your access.");
		}
		const kind = value(d, "kind");
		const parsed = options.safeParse({
			sourceId,
			agreement: value(d, "agreement"),
			plan: {
				type: "transfers",
				sheet: 0,
				header: 0,
				basis: value(d, "basis"),
				mapping: Object.fromEntries(fields.map((name, i) => [name, i])),
				rows: [{ row: 2, home: id, ...(kind ? { kind } : {}) }],
			},
		});
		if (!parsed.success) {
			setBusy(false);
			return setNotice("Check the fields and try again.");
		}
		const result = await act({ kind: "rehearse", options: parsed.data });
		setPreview(result ? { options: parsed.data, result } : undefined);
	}
	const witnesses: Record<Basis, string> = {
		index: "The recorded deed",
		sales: "A closing statement or a list of sales",
	};
	return (
		<fieldset disabled={busy} className="grid min-w-0 gap-3">
			<form
				className="grid min-w-0 gap-3"
				onChange={() => setPreview(undefined)}
				onSubmit={(event) => {
					event.preventDefault();
					void check(new FormData(event.currentTarget));
				}}
			>
				<div className={grid}>
					<label>
						Copied from
						<select name="basis" className={input}>
							{Object.entries(witnesses).map(([key, label]) => (
								<option key={key} value={key}>
									{label}
								</option>
							))}
						</select>
					</label>
					<label>
						Kind of transfer
						<select name="kind" className={input} defaultValue="">
							<option value="">Suggest from the names</option>
							{Object.entries(transferKinds)
								.filter(([key]) => key !== "none")
								.map(([key, label]) => (
									<option key={key} value={key}>
										{label}
									</option>
								))}
						</select>
					</label>
					<label>
						Sellers, one on each line
						<textarea
							name="grantor"
							rows={2}
							maxLength={400}
							className={input}
						/>
					</label>
					<label>
						Buyers, one on each line
						<textarea
							name="grantee"
							rows={2}
							required
							maxLength={400}
							className={input}
						/>
					</label>
					<label>
						Recording date
						<input type="date" name="recorded" className={input} />
					</label>
					<label>
						Deed date
						<input type="date" name="deedDate" className={input} />
					</label>
					<label>
						Closing date
						<input type="date" name="closed" className={input} />
					</label>
					<label>
						Instrument number
						<input name="instrument" maxLength={80} className={input} />
					</label>
					<label>
						Book and page
						<input name="book" maxLength={80} className={input} />
					</label>
					<label>
						Price (USD)
						<input name="price" inputMode="decimal" className={input} />
					</label>
					<label>
						Notes
						<input name="memo" maxLength={400} className={input} />
					</label>
				</div>
				<Agreement />
				<Actions>
					<button type="submit" className={primary}>
						Rehearse the transfer
					</button>
				</Actions>
			</form>
			{notice && <p role="status">{notice}</p>}
			{preview && (
				<Rehearsal
					key={preview.result.snapshot}
					{...preview}
					act={act}
					rows="Transfers you typed in"
					done={() => setPreview(undefined)}
				/>
			)}
			<p className={small}>
				Recording a transfer changes no owner on the roster. That is a separate
				review.
			</p>
		</fieldset>
	);
}
