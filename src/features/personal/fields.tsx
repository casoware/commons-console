import { type ComponentType, lazy, Suspense, useId, useState } from "react";
import { input } from "#/features/account/security";
import { Body } from "#/features/site/published";
import {
	type Folder,
	folderNames,
	folders,
	moreFolders,
} from "../mail/folders";
import {
	cleanSignature,
	signatureBlock,
	signatureLimit,
	type Words,
} from "../mail/signature";
import {
	type Channel,
	type Choice,
	channelNames,
	channels,
	mailNotices,
	type NoticeKey,
	notices,
	turned,
} from "../notifications/catalog";
import {
	type Change,
	conditions,
	type NoticeChange,
	type Setting,
} from "./model";
import type { PersonalSettings } from "./personal.server";

const RichField = lazy(() => import("#/features/site/rich-field"));
const minor = "text-xs text-muted-foreground";

type Field<K extends Setting> = {
	data: PersonalSettings;
	// What is on the screen and not saved yet.
	value: Change[K];
	set: (value: NonNullable<Change[K]>) => void;
};

function Name({ data, value, set }: Field<"name">) {
	return (
		<label className="block">
			Name
			<input
				className={input}
				value={value ?? data.name}
				maxLength={120}
				required
				autoComplete="off"
				onChange={(e) => set(e.target.value)}
			/>
			<span className={minor}>
				Shown wherever the application says who did something
				{data.meets.answers && ", and in the signature"}.
			</span>
		</label>
	);
}

type End = { id: string; title: string; template: string; words: Words };
/** Exactly what a message ends with, as the server puts it together. */
export function Ending({ text, ends }: { text: string; ends: End[] }) {
	const [chosen, setChosen] = useState("");
	const end = ends.find((e) => e.id === chosen) ?? ends[0];
	if (!end) return null;
	return (
		<div className="grid min-w-0 gap-1">
			<div className="flex flex-wrap items-center gap-2">
				<span className={minor}>
					{end.title
						? "How a reply ends from"
						: "How a reply ends, before a mailbox adds its own lines"}
				</span>
				{ends.length > 1 ? (
					<select
						aria-label="Mailbox of the preview"
						className="rounded-lg border bg-background px-2 py-1 text-xs"
						value={end.id}
						onChange={(e) => setChosen(e.target.value)}
					>
						{ends.map((e) => (
							<option key={e.id} value={e.id}>
								{e.title}
							</option>
						))}
					</select>
				) : (
					<span className="text-xs">{end.title}</span>
				)}
			</div>
			<section
				aria-label="Preview of the signature"
				className="min-w-0 border-l-2 pl-3"
			>
				<Body
					text={signatureBlock(cleanSignature(text), end.template, end.words)}
				/>
			</section>
		</div>
	);
}

/** An editor for a signature. `start` is what it holds when it opens. */
export function SignatureEditor({
	start,
	text,
	set,
	hint,
}: {
	start: string;
	text: string;
	set: (text: string) => void;
	hint?: string;
}) {
	const id = useId();
	const length = cleanSignature(text).length;
	return (
		<div className="grid min-w-0 gap-2">
			<p className={minor}>
				{length} of {signatureLimit.characters} characters. {hint}{" "}
				{"{name}, {office}"} and {"{association}"} are filled in when a message
				goes out.
			</p>
			<div className="min-w-0 rounded-lg border bg-background">
				<Suspense fallback={<p className="min-h-56 p-3">Loading editor…</p>}>
					<RichField id={`signature-${id}`} value={start} set={set} />
				</Suspense>
			</div>
		</div>
	);
}

function Signature({ data, value, set }: Field<"signature">) {
	const text = value ?? data.signature;
	return (
		<>
			<SignatureEditor
				start={data.signature}
				text={text}
				set={set}
				hint="It goes below every message sent from a shared mailbox."
			/>
			<Ending
				text={text}
				ends={
					data.mailboxes.length
						? data.mailboxes
						: [{ id: "", title: "", template: "", words: data.words }]
				}
			/>
		</>
	);
}

type GridRow = { notice: NoticeKey } & Choice;
/** Notices down, ways to hear about them across. */
export function NoticeGrid({
	label,
	rows,
	turn,
	disabled,
}: {
	label: string;
	rows: GridRow[];
	turn: (notice: NoticeKey, choice: Choice) => void;
	disabled?: boolean;
}) {
	const box = (row: GridRow, channel: Channel) => {
		const { title, [channel]: starts } = notices[row.notice];
		if (starts === undefined)
			return (
				<span className={minor}>
					{row.notice === "account.managed" ? "Always" : "–"}
				</span>
			);
		return (
			<input
				type="checkbox"
				className="size-4"
				aria-label={`${title}: ${channelNames[channel].toLowerCase()}`}
				disabled={disabled}
				checked={row[channel]}
				onChange={(e) =>
					turn(row.notice, turned(row.notice, row, channel, e.target.checked))
				}
			/>
		);
	};
	return (
		<table className="w-full text-left">
			<caption className="sr-only">{label}</caption>
			<thead>
				<tr className={minor}>
					<th scope="col" className="py-1 font-normal">
						Notice
					</th>
					{channels.map((channel) => (
						<th
							key={channel}
							scope="col"
							className="w-18 py-1 text-center font-normal sm:w-24"
						>
							{channelNames[channel]}
						</th>
					))}
				</tr>
			</thead>
			<tbody>
				{rows.map((row) => (
					<tr key={row.notice} className="border-t">
						<th scope="row" className="py-2 pr-2 font-normal">
							{notices[row.notice].title}
						</th>
						{channels.map((channel) => (
							<td key={channel} className="py-2 text-center">
								{box(row, channel)}
							</td>
						))}
					</tr>
				))}
			</tbody>
		</table>
	);
}

function Notices({ data, value = [], set }: Field<"notices">) {
	const find = (notice: NoticeKey, mailboxId?: string) =>
		value.find(
			(c) => "notice" in c && c.notice === notice && c.mailboxId === mailboxId,
		) as GridRow | undefined;
	const keep = (drop: (c: NoticeChange) => boolean, add: NoticeChange[]) =>
		set([...value.filter((c) => !drop(c)), ...add]);
	const general = data.notices.map((row) => ({
		...row,
		...find(row.notice),
	}));
	const turn = (mailboxId?: string) => (notice: NoticeKey, choice: Choice) =>
		keep(
			(c) => "notice" in c && c.notice === notice && c.mailboxId === mailboxId,
			[{ notice, ...choice, ...(mailboxId ? { mailboxId } : {}) }],
		);
	const now = general.filter((row) => row.concerns);
	const later = general.filter((row) => !row.concerns);
	return (
		<div className="grid min-w-0 gap-3">
			<NoticeGrid label="Notices" rows={now} turn={turn()} />
			{!data.self && later.length > 0 && (
				<details>
					<summary className="cursor-pointer">
						Notices that do not concern {data.name} yet
					</summary>
					<NoticeGrid
						label="Notices that do not concern this person yet"
						rows={later}
						turn={turn()}
					/>
				</details>
			)}
			{data.mailboxes.map((box) => {
				const reset = value.some((c) => "same" in c && c.mailboxId === box.id);
				const before = reset ? {} : box.own;
				const own =
					Object.keys(before).length > 0 ||
					value.some((c) => "notice" in c && c.mailboxId === box.id);
				const rows = mailNotices.map((notice) => {
					const { app, email } =
						find(notice, box.id) ??
						before[notice] ??
						(general.find((g) => g.notice === notice) as GridRow);
					return { notice, app, email };
				});
				return (
					<fieldset key={box.id} className="min-w-0 border-t pt-2">
						<legend className="sr-only">{box.title}</legend>
						<label>
							<input
								type="checkbox"
								checked={own}
								onChange={(e) =>
									keep(
										(c) =>
											c.mailboxId === box.id &&
											(!e.target.checked || "notice" in c),
										e.target.checked
											? rows.map((r) => ({ ...r, mailboxId: box.id }))
											: [{ mailboxId: box.id, same: true }],
									)
								}
							/>{" "}
							Different for the mailbox {box.title}
						</label>
						{own && (
							<NoticeGrid
								label={`Notices of ${box.title}`}
								rows={rows}
								turn={turn(box.id)}
							/>
						)}
					</fieldset>
				);
			})}
		</div>
	);
}

function ActingAs({ data, value, set }: Field<"actingAs">) {
	const { offices } = data;
	if (!offices.length) return null;
	const now = value ?? data.actingAs;
	const [only] = offices.length === 1 ? offices : [];
	return (
		<label className="block">
			After signing in, act as
			<select
				className={input}
				// With a single office there is nothing to choose between all and one.
				value={only && now === only.id ? "every" : now}
				onChange={(e) => set(e.target.value)}
			>
				<option value="personal">Personal account</option>
				<option value="every">{only ? only.title : "All my offices"}</option>
				{!only &&
					offices.map((o) => (
						<option key={o.id} value={o.id}>
							{o.title} only
						</option>
					))}
			</select>
			<span className={minor}>
				Counts from the next sign-in. “Acting as” at the top of the screen
				changes it at any time.
			</span>
		</label>
	);
}

function Inbox({ data, value, set }: Field<"inbox">) {
	const { mailboxes } = data;
	if (!mailboxes.length) return null;
	const now = value ?? data.inbox;
	return (
		<div className="grid min-w-0 gap-3 sm:grid-cols-2">
			<label className="block min-w-0">
				The inbox opens with
				<select
					className={input}
					value={now.mailboxId ?? ""}
					onChange={(e) => set({ ...now, mailboxId: e.target.value || null })}
				>
					<option value="">All mailboxes</option>
					{mailboxes.map((b) => (
						<option key={b.id} value={b.id}>
							{b.title}
						</option>
					))}
				</select>
			</label>
			<label className="block min-w-0">
				Folder
				<select
					className={input}
					value={now.folder}
					onChange={(e) => set({ ...now, folder: e.target.value as Folder })}
				>
					{[...Object.keys(folders), ...Object.keys(moreFolders)].map((key) => (
						<option key={key} value={key}>
							{folderNames[key as Folder]}
						</option>
					))}
				</select>
			</label>
		</div>
	);
}

// A setting without a field does not compile.
export const fields: { [K in Setting]: ComponentType<Field<K>> } = {
	name: Name,
	signature: Signature,
	notices: Notices,
	actingAs: ActingAs,
	inbox: Inbox,
};
/** Whether the screen has anything to offer for it. */
export const shown = (key: Setting, data: PersonalSettings) => {
	const need = conditions[key];
	if (need && !data.meets[need]) return false;
	switch (key) {
		case "actingAs":
			return data.offices.length > 0;
		case "inbox":
			return data.mailboxes.length > 0;
		default:
			return true;
	}
};
