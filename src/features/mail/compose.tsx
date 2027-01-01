import { Link } from "@tanstack/react-router";
import {
	type FormEvent,
	lazy,
	Suspense,
	useEffect,
	useRef,
	useState,
} from "react";
import { button, input, secondary } from "#/features/account/security";
import { HeldNotice } from "#/features/outbound/limited";
import { Body } from "#/features/site/published";
import { addresses, type Draft, draft } from "./input";
import { fill, forwardMark, splitForward } from "./signature";
import {
	type Box,
	field,
	type Inbox,
	type Message,
	minor,
	row,
	split,
	stamp,
	stateHint,
	states,
} from "./view";

const RichField = lazy(() => import("#/features/site/rich-field"));
export type Editing = {
	boxId: string;
	// The number of the newest message that its author has seen.
	version?: number;
	source?: Message;
	all?: boolean;
	// A new message to other people that quotes the source.
	forward?: boolean;
};
function encode(file: File) {
	return new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result).split(",")[1]);
		reader.onerror = reject;
		reader.readAsDataURL(file);
	});
}

type Files = NonNullable<Inbox["detail"]>["attachments"];
const quoted = (m: Message) =>
	[
		forwardMark,
		`From: ${m.sender}`,
		`Date: ${stamp(m.receivedAt)}`,
		`Subject: ${m.subject}`,
		`To: ${m.recipients.join(", ")}`,
		"",
		m.body,
	].join("\n");

export function Compose({
	box,
	edit,
	version,
	files = [],
	signing,
	save,
	close,
	docked,
	boxes = [],
	choose,
}: {
	box: Box;
	edit: Editing;
	version?: number;
	// Attachments of the draft or of the message being forwarded.
	files?: Files;
	signing: Inbox["signing"];
	// With a state it also goes out, and the conversation moves there.
	save: (
		draft: Draft,
		send?: { state: keyof typeof states; seen?: number },
	) => Promise<void>;
	close: () => void;
	// Under a conversation, which names and closes it.
	docked?: boolean;
	// For a new message: the mailboxes it can come from.
	boxes?: Box[];
	choose?: (box: Box) => void;
}) {
	const { source, all } = edit;
	const forwarded = edit.forward ? source : undefined;
	const saved = !forwarded && source?.status === "draft" ? source : undefined;
	const original = source && !saved && !forwarded ? source : undefined;
	const replying = !!(original || saved?.replyToId);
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
	const before = splitForward(
		saved?.body ?? (forwarded ? quoted(forwarded).slice(0, 90000) : ""),
	);
	const [body, setBody] = useState(before.own);
	// The editor reads its text when it opens. A new number opens it again.
	const [opened, setOpened] = useState(0);
	const [everyone, setEveryone] = useState([...to, ...cc]);
	const form = useRef<HTMLFormElement>(null);
	// On a small screen it opens below the conversation, which can be long.
	useEffect(() => {
		form.current?.scrollIntoView({ block: "nearest" });
	}, []);
	const people = useRef<HTMLDetailsElement>(null);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [read, setRead] = useState(edit.version);
	const stale = replying && version !== read;
	const sign = replying ? signing.reply : signing.send;
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const sends =
			(event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
			"send";
		setError("");
		const data = new FormData(event.currentTarget);
		setBusy(true);
		try {
			const kept = data.getAll("keep").map(String);
			const added = data
				.getAll("files")
				.filter((x): x is File => typeof x !== "string" && !!x.name);
			if (added.length > 5 || added.reduce((n, f) => n + f.size, 0) > 4500000) {
				setError("Choose up to five files totaling at most 4.5 MB.");
				return;
			}
			const parsed = draft.safeParse({
				mailboxId: box.id,
				sender: field(data, "sender"),
				to: addresses(field(data, "to")),
				cc: addresses(field(data, "cc")),
				bcc: addresses(field(data, "bcc")),
				forwardOfId: forwarded?.id,
				forwardFiles: forwarded && kept,
				removeFiles: saved
					? files.map((f) => f.id).filter((id) => !kept.includes(id))
					: undefined,
				body: [body.trim(), before.forwarded].filter(Boolean).join("\n\n"),
				subject: field(data, "subject"),
				replyToId: original?.id ?? saved?.replyToId ?? undefined,
				messageId: saved?.id,
				draftVersion: saved?.draftVersion,
				threadVersion: replying ? edit.version : undefined,
				attachments: await Promise.all(
					added.map(async (file) => ({
						name: file.name,
						content: await encode(file),
					})),
				),
			});
			if (!parsed.success) {
				setError("Check addresses, subject, body and attachments.");
				return;
			}
			await save(
				parsed.data,
				sends
					? {
							state: field(data, "state") as keyof typeof states,
							seen: read === edit.version ? undefined : read,
						}
					: undefined,
			);
		} catch {
			setError("Could not save. Check access and recipients.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<form
			className="grid min-w-0 gap-3 text-sm"
			onSubmit={submit}
			ref={form}
			onBlur={() => {
				if (!form.current) return;
				const data = new FormData(form.current);
				setEveryone(
					["to", "cc", "bcc"].flatMap((name) => addresses(field(data, name))),
				);
			}}
		>
			{!docked && (
				<div className={row}>
					<h1 className="mr-auto text-lg font-semibold">New message</h1>
					<button type="button" className={secondary} onClick={close}>
						Close
					</button>
				</div>
			)}
			<fieldset className="grid min-w-0 gap-3" disabled={busy}>
				{boxes.length > 1 && choose && (
					<label>
						Mailbox
						<select
							className={input}
							value={box.id}
							onChange={(e) => {
								const next = boxes.find((b) => b.id === e.target.value);
								if (next) choose(next);
							}}
						>
							{boxes.map((b) => (
								<option key={b.id} value={b.id}>
									{b.title}
								</option>
							))}
						</select>
					</label>
				)}
				{/* An answer shows who gets it in one line, and opens to change it. */}
				<details
					ref={people}
					open={!replying}
					className="min-w-0"
					onInvalidCapture={() => {
						if (people.current) people.current.open = true;
					}}
				>
					<summary
						className={`${minor} cursor-pointer ${replying ? "" : "sr-only"}`}
					>
						To {everyone.join(", ") || "nobody yet"}
					</summary>
					<div className={`grid min-w-0 gap-3 ${replying ? "pt-3" : ""}`}>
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
							<label>
								Bcc
								<input
									name="bcc"
									type="email"
									multiple
									className={input}
									defaultValue={saved?.bcc.join(", ")}
								/>
							</label>
						</div>
						<p className={minor}>
							Separate addresses with commas.{" "}
							{replying && !box.send
								? "Your access covers replies to the people already in this conversation."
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
									(original
										? /^re:/i.test(original.subject)
											? original.subject
											: `Re: ${original.subject.slice(0, 196)}`
										: forwarded
											? `Fwd: ${forwarded.subject.slice(0, 195)}`
											: "")
								}
							/>
						</label>
					</div>
				</details>
				<div className="min-w-0 rounded-lg border bg-background">
					<Suspense fallback={<p className="p-3">Loading editor…</p>}>
						<RichField
							key={opened}
							id={`mail-${saved?.id ?? original?.id ?? box.id}`}
							value={body}
							set={setBody}
						/>
					</Suspense>
				</div>
				{sign && (
					<details open={!docked}>
						<summary className={`${minor} cursor-pointer`}>
							Ends with your signature
							{sign.own ? "" : ". You have none of your own yet"}
						</summary>
						<div className="mt-2 border-l-2 pl-3">
							<Body text={sign.text} />
							<Link
								to="/app/security"
								search={{ view: "name" }}
								className={`${minor} underline`}
							>
								{sign.own ? "Change your signature" : "Write one"}
							</Link>
						</div>
					</details>
				)}
				{before.forwarded && (
					<details>
						<summary className={`${minor} cursor-pointer`}>
							Show the forwarded message
						</summary>
						<div className="mt-2 max-h-64 overflow-auto border-l-2 pl-3 whitespace-pre-wrap">
							{before.forwarded}
						</div>
					</details>
				)}
				{files.length > 0 && (
					<fieldset className="grid gap-1">
						<legend>
							{forwarded ? "Attachments to forward" : "Saved attachments"}
						</legend>
						{files.map((f) => (
							<label key={f.id}>
								<input
									type="checkbox"
									name="keep"
									value={f.id}
									defaultChecked
								/>{" "}
								{f.name} · {f.bytes.toLocaleString()} bytes
							</label>
						))}
					</fieldset>
				)}
				<div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
					<label className="min-w-0" title="Up to 5 files, 4.5 MB in total">
						<span className={`${minor} mr-2`}>
							{files.length ? "Attach more" : "Attach"}
						</span>
						<input
							type="file"
							name="files"
							multiple
							className="max-w-full text-sm file:mr-2 file:rounded-lg file:border file:border-solid file:border-input file:bg-background file:px-2 file:py-1"
						/>
					</label>
					{box.templates.length > 0 && (
						<select
							aria-label="Saved reply"
							className="field max-w-48"
							value=""
							onChange={(e) => {
								const { body: text } = box.templates[Number(e.target.value)];
								setBody(
									[sign ? fill(text, sign.words) : text, body.trim()]
										.filter(Boolean)
										.join("\n\n"),
								);
								setOpened(opened + 1);
							}}
						>
							<option disabled value="">
								Insert a saved reply
							</option>
							{box.templates.map((t, i) => (
								<option key={t.name + t.body} value={i}>
									{t.name}
								</option>
							))}
						</select>
					)}
				</div>
				<HeldNotice addresses={everyone} />
				{stale && (
					<div role="alert" className="border-l-4 border-l-warning pl-3">
						<p>
							Somebody answered or a new message arrived since you began. Read
							the conversation above before you send this.
						</p>
						<button
							type="button"
							className={`${secondary} mt-2`}
							onClick={() => setRead(version)}
						>
							I have read it
						</button>
					</div>
				)}
				{error && <p role="alert">{error}</p>}
				<div
					className={`flex flex-wrap items-center gap-3 ${docked ? "sticky -bottom-2 border-t bg-background py-2" : ""}`}
				>
					<button
						disabled={stale || box.syncState === "unconfigured"}
						type="submit"
						value="send"
						className={button}
					>
						Send
					</button>
					<label title={stateHint}>
						<span className={`${minor} mr-2`}>Then set to</span>
						<select name="state" className="field" defaultValue="waiting">
							{Object.entries(states).map(([id, title]) => (
								<option key={id} value={id}>
									{title}
								</option>
							))}
						</select>
					</label>
					<button type="submit" value="save" className={secondary}>
						Save draft
					</button>
				</div>
			</fieldset>
		</form>
	);
}
