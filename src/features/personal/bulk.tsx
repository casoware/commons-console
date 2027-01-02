import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
	Actions,
	DialogButton,
	SaidContext,
	useClose,
} from "#/components/dialog";
import { button, input } from "#/features/account/security";
import { signatureLimit, type Words } from "../mail/signature";
import {
	type Channel,
	channels,
	mailNotices,
	type NoticeKey,
	notices,
} from "../notifications/catalog";
import { button as plain } from "../site/published";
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
	const [sure, setSure] = useState(false);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const signing = userIds.filter((id) => signers.includes(id));
	async function save(change: Many["change"], ids = userIds) {
		const { length } = ids;
		if (busy || !length) return false;
		setBusy(true);
		setMessage("");
		setSure(false);
		try {
			const answer = await saveForMany({
				data: { userIds: ids, mailboxId: mailbox?.id, change },
			});
			if (!answer.ok) {
				setMessage(answer.message);
				return false;
			}
			const { result } = answer;
			setMessage(
				result
					? `Changed for ${result} of ${length}.${result < length ? " For the others it was so already." : ""}`
					: "It was so already for everybody chosen.",
			);
			await done();
			return true;
		} catch {
			setMessage("Could not save. Refresh and try again.");
			return false;
		} finally {
			setBusy(false);
		}
	}
	return (
		<SaidContext value={message}>
			{userIds.length > 0 && (
				<fieldset
					disabled={busy}
					aria-label="Change everybody chosen"
					className="sticky top-(--below-bar) z-10 flex min-w-0 flex-wrap items-center gap-2 bg-background py-2 text-sm"
				>
					<strong>
						{userIds.length === 1
							? "1 person chosen"
							: `${userIds.length} people chosen`}
					</strong>
					<DialogButton label="Change notices">
						<NoticeForm of={mailbox && "mailbox"} save={save} />
					</DialogButton>
					{signing.length > 0 && (
						<DialogButton
							label={`Fill in signatures (${signing.length} of ${userIds.length})`}
							hint="Only for people who answer a shared mailbox"
							wide
						>
							<Template
								userIds={signing}
								people={mailbox?.people}
								save={(change) => save(change, signing)}
							/>
						</DialogButton>
					)}
					{!mailbox && (
						<button
							type="button"
							className={plain}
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
				</fieldset>
			)}
			<output aria-live="polite" className="block text-sm empty:hidden">
				{message}
			</output>
		</SaidContext>
	);
}

function NoticeForm({
	of: mailbox,
	save,
}: {
	of?: "mailbox";
	save: (change: Many["change"]) => Promise<boolean>;
}) {
	const close = useClose();
	const [notice, setNotice] = useState(all);
	const [way, setWay] = useState<Way>("both");
	const [busy, setBusy] = useState(false);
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
	async function turn(on: boolean) {
		setBusy(true);
		if (await save({ kind: "notice", notices: chosen, channel, on })) close();
		else setBusy(false);
	}
	return (
		<fieldset disabled={busy} className="grid min-w-0 gap-3">
			<div className="grid min-w-0 gap-3">
				<label className="min-w-0">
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
				<label className="min-w-0">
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
			</div>
			{has.length > 1 && channel !== "both" && (
				<p className="text-muted-foreground">
					{channel === "app"
						? "The email copies the notice in the application, so turning that off ends the email too."
						: "The email copies the notice in the application, so turning the email on turns that on too."}
				</p>
			)}
			<Actions>
				<button type="button" className={button} onClick={() => turn(false)}>
					Turn off
				</button>
				<button type="button" className={button} onClick={() => turn(true)}>
					Turn on
				</button>
			</Actions>
		</fieldset>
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
	save: (change: Many["change"]) => Promise<boolean>;
}) {
	const close = useClose();
	const [busy, setBusy] = useState(false);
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
		<div className="grid min-w-0 gap-3">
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
			<Actions>
				<button
					type="button"
					className={button}
					disabled={busy || text.length > signatureLimit.characters * 4}
					onClick={async () => {
						setBusy(true);
						if (await save({ kind: "signature", signature: text })) close();
						else setBusy(false);
					}}
				>
					Save {userIds.length === 1 ? "signature" : "signatures"}
				</button>
			</Actions>
		</div>
	);
}
