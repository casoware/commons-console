import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { button, input, secondary } from "#/features/account/security";
import { signatureLimit, type Words } from "../mail/signature";
import { mailNotices, type NoticeKey, notices } from "../notifications/catalog";
import { Ending, SignatureEditor } from "./fields";
import type { Many } from "./model";
import { readEndings, saveForMany } from "./personal.functions";

type Chosen = { id: string; name: string; template: string; words: Words }[];
const all = "mail";

/**
 * One change for several people at once. With a mailbox, it is for whoever
 * manages it and reaches no further than that mailbox.
 */
export function Bulk({
	userIds,
	mailbox,
	done,
}: {
	userIds: string[];
	mailbox?: { id: string; people: Chosen };
	// After something was saved.
	done: () => Promise<unknown>;
}) {
	const [notice, setNotice] = useState(all);
	const [filling, setFilling] = useState(false);
	const [sure, setSure] = useState(false);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const { length } = userIds;
	const offered = (Object.keys(notices) as NoticeKey[]).filter(
		(key) => !mailbox || notices[key].mailbox,
	);
	async function save(change: Many["change"]) {
		if (busy || !length) return;
		setBusy(true);
		setMessage("");
		setSure(false);
		try {
			const answer = await saveForMany({
				data: { userIds, mailboxId: mailbox?.id, change },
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
	const turn = (on: boolean) => {
		const chosen =
			notice === all ? mailNotices : offered.filter((key) => key === notice);
		const email = chosen.some((key) => notices[key].email !== undefined);
		// On means every way the notice has. Off in the application is off by
		// email too.
		const copies = chosen.every((key) => notices[key].app !== undefined);
		return save({
			kind: "notice",
			notices: chosen,
			channel: on ? (email ? "email" : "app") : copies ? "app" : "email",
			on,
		});
	};
	return (
		<div className="grid min-w-0 gap-3 text-sm">
			{length > 0 && (
				<fieldset
					disabled={busy}
					className="grid min-w-0 gap-3 rounded-lg border bg-card p-3"
				>
					<legend className="px-1 font-medium">
						{length === 1 ? "1 person chosen" : `${length} people chosen`}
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
					<div className="flex flex-wrap gap-x-4 gap-y-2">
						<button
							type="button"
							className={secondary}
							aria-expanded={filling}
							onClick={() => setFilling(!filling)}
						>
							{filling ? "Cancel" : "Fill in signatures"}
						</button>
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
					{filling && (
						<Template userIds={userIds} people={mailbox?.people} save={save} />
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
				hint="Replaces the signature of everybody chosen, for all their mailboxes."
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
