import { type FormEvent, useState } from "react";
import { button, input, secondary } from "#/features/account/security";
import { addresses, type Draft, draft } from "./input";
import {
	type Box,
	field,
	type Message,
	minor,
	panel,
	row,
	split,
} from "./view";
export type Editing = {
	boxId: string;
	version?: number;
	source?: Message;
	all?: boolean;
};
function encode(file: File) {
	return new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result).split(",")[1]);
		reader.onerror = reject;
		reader.readAsDataURL(file);
	});
}

export function Compose({
	box,
	edit,
	version,
	save,
	close,
}: {
	box: Box;
	edit: Editing;
	version?: number;
	save: (draft: Draft) => Promise<void>;
	close: () => void;
}) {
	const { source, all } = edit;
	const saved = source?.status === "draft" ? source : undefined;
	const original = source && !saved ? source : undefined;
	const identities = [box.address, ...box.aliases];
	const recipients = original
		? original.status === "sent"
			? original.recipients
			: original.replyTo.length
				? original.replyTo
				: [original.sender]
		: [];
	const to =
		saved?.recipients ?? recipients.filter((x) => !identities.includes(x));
	const cc =
		saved?.cc ??
		(all && original
			? [...new Set([...original.recipients, ...original.cc])].filter(
					(x) => !identities.includes(x) && !to.includes(x),
				)
			: []);
	const [body, setBody] = useState(
		saved?.body ?? (box.signature ? `\n\n${box.signature}` : ""),
	);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const stale = version !== edit.version;
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setError("");
		setBusy(true);
		try {
			const data = new FormData(event.currentTarget);
			const files = data
				.getAll("files")
				.filter((x): x is File => typeof x !== "string" && !!x.name);
			if (files.length > 5 || files.reduce((n, f) => n + f.size, 0) > 4500000) {
				setError("Choose up to five files totaling at most 4.5 MB.");
				return;
			}
			const parsed = draft.safeParse({
				mailboxId: box.id,
				sender: field(data, "sender"),
				to: addresses(field(data, "to")),
				cc: addresses(field(data, "cc")),
				body,
				subject: field(data, "subject"),
				replyToId: original?.id ?? saved?.replyToId ?? undefined,
				messageId: saved?.id,
				draftVersion: saved?.draftVersion,
				threadVersion: version,
				attachments: await Promise.all(
					files.map(async (file) => ({
						name: file.name,
						content: await encode(file),
					})),
				),
			});
			if (!parsed.success) {
				setError("Check addresses, subject, body and attachments.");
				return;
			}
			await save(parsed.data);
		} catch {
			setError("Could not save. Check access, recipients and recent replies.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<form className={panel} onSubmit={submit}>
			<div className={row}>
				<h2 className="font-semibold">
					{saved
						? "Edit draft"
						: original
							? all
								? "Reply all"
								: "Reply"
							: "New message"}
				</h2>
				<button type="button" className={secondary} onClick={close}>
					Close editor
				</button>
			</div>
			<fieldset className="grid min-w-0 gap-3" disabled={busy}>
				<label>
					From
					<select
						name="sender"
						className={input}
						defaultValue={
							saved?.sender ??
							identities.find((x) => original?.recipients.includes(x))
						}
					>
						{identities.map((x) => (
							<option key={x}>{x}</option>
						))}
					</select>
				</label>
				<div className={split}>
					<label>
						To
						<input
							name="to"
							type="email"
							multiple
							required
							className={input}
							defaultValue={to.join(", ")}
						/>
					</label>
					<label>
						Cc
						<input
							name="cc"
							type="email"
							multiple
							className={input}
							defaultValue={cc.join(", ")}
						/>
					</label>
				</div>
				<p className={minor}>
					Separate addresses with commas.{" "}
					{original || saved?.replyToId
						? "Replies are limited to the original participants."
						: ""}
				</p>
				<label>
					Subject
					<input
						name="subject"
						className={input}
						required
						maxLength={200}
						defaultValue={
							saved?.subject ??
							(original ? `Re: ${original.subject.slice(0, 196)}` : "")
						}
					/>
				</label>
				{box.templates.length > 0 && (
					<label>
						Insert above message
						<select
							className={input}
							value=""
							onChange={(e) =>
								setBody(
									`${box.templates[Number(e.target.value)].body}\n\n${body}`,
								)
							}
						>
							<option disabled value="">
								Select template
							</option>
							{box.templates.map((t, i) => (
								<option key={t.name + t.body} value={i}>
									{t.name}
								</option>
							))}
						</select>
					</label>
				)}
				<label>
					Message
					<textarea
						className={input}
						rows={8}
						name="body"
						required
						maxLength={100000}
						value={body}
						onChange={(e) => setBody(e.target.value)}
					/>
				</label>
				{saved ? (
					<p className={minor}>Saved attachments stay with this draft.</p>
				) : (
					<label>
						Attachments · up to 5 files, 4.5 MB total
						<input type="file" name="files" multiple className={input} />
					</label>
				)}
				{stale && (
					<p role="alert">
						Conversation changed. Review the latest messages before editing
						again.
					</p>
				)}
				{error && <p role="alert">{error}</p>}
				<button disabled={stale} type="submit" className={button}>
					Save and preview
				</button>
			</fieldset>
		</form>
	);
}
