import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { button, input, secondary } from "#/features/account/security";
import { signatureLimit, type Words } from "../mail/signature";
import {
	type Channel,
	channels,
	mailNotices,
	type NoticeKey,
	notices,
} from "../notifications/catalog";
import { Ending, SignatureEditor } from "./fields";
import type { Many } from "./model";
import { readEndings, saveForMany } from "./personal.functions";

type Chosen = { id: string; name: string; template: string; words: Words }[];
const all = "mail";
type Way = Channel | "both";
const ways: Record<Way, string> = {
	both: "Both",
	email: "By email only",
	app: "In the application only",
};

/**
 * One change for several people at once. With a mailbox, it is for whoever
 * manages it and reaches no further than that mailbox.
 */
export function Bulk({
	userIds,
	signers,
	mailbox,
	done,
}: {
	userIds: string[];
	// Those who answer a shared mailbox. Nobody else has a signature.
	signers: string[];
	mailbox?: { id: string; people: Chosen };
	// After something was saved.
	done: () => Promise<unknown>;
}) {
	const [notice, setNotice] = useState(all);
	const [way, setWay] = useState<Way>("both");
	const [filling, setFilling] = useState(false);
	const [sure, setSure] = useState(false);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const signing = userIds.filter((id) => signers.includes(id));
	const offered = (Object.keys(notices) as NoticeKey[]).filter(
		(key) => !mailbox || notices[key].mailbox,
	);
	const chosen =
		notice === all ? mailNotices : offered.filter((key) => key === notice);
	// The ways at least one of these notices has.
	const has = channels.filter((channel) =>
		chosen.some((key) => notices[key][channel] !== undefined),
	);
	const channel: Way = has.length === 1 ? has[0] : way;
	async function save(change: Many["change"], ids = userIds) {
		const { length } = ids;
		if (busy || !length) return;
		setBusy(true);
		setMessage("");
		setSure(false);
		try {
			const answer = await saveForMany({
				data: { userIds: ids, mailboxId: mailbox?.id, change },
			});
			if (!answer.ok) {
				setMessage(answer.message);
				return;
			}
			const { result } = answer;
			setMessage(
				result
					? `Changed for ${result} of ${length}.${result < length ? " For the others it was so already." : ""}`
					: "It was so already for everybody chosen.",
			);
			setFilling(false);
			await done();
		} catch {
			setMessage("Could not save. Refresh and try again.");
		} finally {
			setBusy(false);
		}
	}
	const turn = (on: boolean) =>
		save({ kind: "notice", notices: chosen, channel, on });
	return (
		<div className="grid min-w-0 gap-3 text-sm">
			{userIds.length > 0 && (
				<fieldset
					disabled={busy}
					className="grid min-w-0 gap-3 rounded-lg border bg-card p-3"
				>
					<legend className="px-1 font-medium">
						{userIds.length === 1
							? "1 person chosen"
							: `${userIds.length} people chosen`}
					</legend>
					<div className="flex min-w-0 flex-wrap items-end gap-3">
						<label className="min-w-0 flex-1 basis-56">
							Notice
							<select
								className={input}
								value={notice}
								onChange={(e) => setNotice(e.target.value)}
							>
								<option value={all}>
									{mailbox
										? "All notices of this mailbox"
										: "All notices about shared mail"}
								</option>
								{offered.map((key) => (
									<option key={key} value={key}>
										{notices[key].title}
									</option>
								))}
							</select>
						</label>
						<label className="min-w-0 flex-1 basis-44">
							Which way
							<select
								className={input}
								value={channel}
								disabled={has.length === 1}
								onChange={(e) => setWay(e.target.value as Way)}
							>
								{(has.length === 1 ? has : (Object.keys(ways) as Way[])).map(
									(key) => (
										<option key={key} value={key}>
											{ways[key]}
										</option>
									),
								)}
							</select>
						</label>
						<button
							type="button"
							className={button}
							onClick={() => turn(false)}
						>
							Turn off
						</button>
						<button type="button" className={button} onClick={() => turn(true)}>
							Turn on
						</button>
					</div>
					{has.length > 1 && channel !== "both" && (
						<p className="text-muted-foreground">
							{channel === "app"
								? "The email copies the notice in the application, so turning that off ends the email too."
								: "The email copies the notice in the application, so turning the email on turns that on too."}
						</p>
					)}
					<div className="flex flex-wrap gap-x-4 gap-y-2">
						{signing.length > 0 && (
							<button
								type="button"
								className={secondary}
								title="Only for people who answer a shared mailbox"
								aria-expanded={filling}
								onClick={() => setFilling(!filling)}
							>
								{filling
									? "Cancel"
									: `Fill in signatures (${signing.length} of ${userIds.length})`}
							</button>
						)}
						{!mailbox && (
							<button
								type="button"
								className={secondary}
								title="What a new account starts with, as set under Settings. Replaces every notice choice of these people, also those for one mailbox."
								onClick={() =>
									sure ? save({ kind: "defaults" }) : setSure(true)
								}
							>
								{sure
									? "Confirm: replace all their notice choices"
									: "Apply the defaults for notices"}
							</button>
						)}
					</div>
					{filling && signing.length > 0 && (
						<Template
							userIds={signing}
							people={mailbox?.people}
							save={(change) => save(change, signing)}
						/>
					)}
				</fieldset>
			)}
			<output aria-live="polite" className="empty:hidden">
				{message}
			</output>
		</div>
	);
}

const start = "{name}\n{office}";
function Template({
	userIds,
	people,
	save,
}: {
	userIds: string[];
	people?: Chosen;
	save: (change: Many["change"]) => Promise<void>;
}) {
	const [text, setText] = useState(start);
	const { data } = useQuery({
		queryKey: ["signature-endings", userIds],
		queryFn: () => readEndings({ data: { userIds } }),
		enabled: !people,
		gcTime: 0,
		refetchOnWindowFocus: false,
	});
	const chosen = (people ?? data ?? []).filter((p) => userIds.includes(p.id));
	return (
		<div className="grid min-w-0 gap-3 border-t pt-3">
			<SignatureEditor
				start={start}
				text={text}
				set={setText}
				hint="Replaces the signature of everybody chosen who answers a shared mailbox, for all their mailboxes."
			/>
			<Ending
				text={text}
				ends={chosen.map(({ id, name, template, words }) => ({
					id,
					title: name,
					template,
					words,
				}))}
			/>
			<button
				type="button"
				className={`${button} justify-self-start`}
				disabled={text.length > signatureLimit.characters * 4}
				onClick={() => save({ kind: "signature", signature: text })}
			>
				Save {userIds.length === 1 ? "signature" : "signatures"}
			</button>
		</div>
	);
}
