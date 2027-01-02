import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { type ComponentType, type FormEvent, useState } from "react";
import { button } from "#/features/account/security";
import { channelNames, notices } from "../notifications/catalog";
import { fields, shown } from "./fields";
import {
	type Change,
	type Changed,
	change,
	type Setting,
	settingKeys,
	settingTitles,
} from "./model";
import { readPersonal, savePersonal } from "./personal.functions";
import type { PersonalSettings as Data } from "./personal.server";

/**
 * Everything a person can set for themselves. With `userId`, an administrator
 * sets the same for that person. Both show every entry of `settings` whose
 * condition the person meets.
 */
export function PersonalSettings({
	userId,
	only,
}: {
	userId?: string;
	// The parts to show. What was typed into the others stays.
	only?: readonly (Setting | "history")[];
}) {
	const offers = (key: Setting | "history") => !only || only.includes(key);
	const router = useRouter();
	const { data, refetch, isError } = useQuery({
		queryKey: ["personal-settings", userId ?? ""],
		queryFn: () => readPersonal({ data: { userId } }),
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: false,
	});
	const [draft, setDraft] = useState<Change>({});
	// The fields start again from what was saved.
	const [round, setRound] = useState(0);
	const [message, setMessage] = useState("");
	const [busy, setBusy] = useState(false);
	if (isError || data === null)
		return <p role="alert">Settings unavailable. Refresh and try again.</p>;
	if (!data) return <p>Loading settings…</p>;
	async function save(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (busy) return;
		const parsed = change.safeParse(draft);
		if (!parsed.success) {
			setMessage(parsed.error.issues[0].message);
			return;
		}
		setBusy(true);
		setMessage("");
		try {
			const answer = await savePersonal({
				data: { who: { userId }, change: draft },
			});
			if (!answer.ok) {
				setMessage(answer.message);
				return;
			}
			setMessage(
				!answer.result
					? "Nothing was different."
					: userId
						? `Saved for ${parsed.data.name ?? data?.name}.`
						: "Saved.",
			);
			await refetch();
			setDraft({});
			setRound(round + 1);
			// The name is also in the header and in the list.
			if (draft.name) await router.invalidate();
		} catch {
			setMessage("Could not save. Refresh and try again.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<div className="min-w-0 space-y-6 text-sm">
			<form
				className="min-w-0 space-y-6"
				hidden={!settingKeys.some((key) => offers(key) && shown(key, data))}
				onSubmit={save}
			>
				{settingKeys
					.filter((key) => shown(key, data))
					.map((key) => (
						<section
							key={`${key} ${round}`}
							id={key}
							hidden={!offers(key)}
							className="min-w-0 scroll-mt-20 space-y-3 border-t pt-5"
						>
							{/* Alone on a page, the heading of the page names it. */}
							{only?.length !== 1 && (
								<h2 className="text-base font-medium">{settingTitles[key]}</h2>
							)}
							<Field
								name={key}
								data={data}
								draft={draft}
								set={(value) => setDraft((old) => ({ ...old, ...value }))}
							/>
						</section>
					))}
				<div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-4 border-t bg-background py-3">
					<button
						type="submit"
						className={button}
						disabled={busy || !Object.keys(draft).length}
					>
						{busy ? "Saving…" : "Save settings"}
					</button>
					<output aria-live="polite">{message}</output>
				</div>
			</form>
			{offers("history") && <History entries={data.history} alone={!!only} />}
		</div>
	);
}
function Field({
	name,
	data,
	draft,
	set,
}: {
	name: Setting;
	data: Data;
	draft: Change;
	set: (value: Change) => void;
}) {
	const One = fields[name] as ComponentType<{
		data: Data;
		value: unknown;
		set: (value: unknown) => void;
	}>;
	return (
		<One
			data={data}
			value={draft[name]}
			set={(value) => set({ [name]: value })}
		/>
	);
}

const words = (c: Changed) => {
	if (c.setting !== "notices") return settingTitles[c.setting];
	const place = c.mailbox ? ` (${c.mailbox})` : "";
	if ("same" in c) return `Notices of ${c.mailbox}: same as for every mailbox`;
	const { title } = notices[c.notice];
	const on = (["app", "email"] as const).filter((channel) => c[channel]);
	return `${title}${place}: ${on.length ? on.map((channel) => channelNames[channel].toLowerCase()).join(" and ") : "off"}`;
};
const when = new Intl.DateTimeFormat("en-US", {
	dateStyle: "medium",
	timeStyle: "short",
});
const roles = {
	superuser: "superuser",
	administrator: "administrator",
	mailbox: "mailbox manager",
};

/** What happened to the account, newest first. The person sees it too. */
function History({
	entries,
	alone,
}: {
	entries: Data["history"];
	alone: boolean;
}) {
	return (
		<section id="history" className="scroll-mt-20 space-y-3 border-t pt-5">
			{!alone && <h2 className="text-base font-medium">Account history</h2>}
			{entries.length ? (
				<ul className="divide-y">
					{entries.map((entry) => (
						<li key={entry.id} className="min-w-0 break-words py-2">
							{entry.text ? (
								<p>{entry.text}</p>
							) : (
								entry.changes.map((c) => <p key={words(c)}>{words(c)}</p>)
							)}
							<p className="text-xs text-muted-foreground">
								{entry.self || !entry.by
									? ""
									: `Changed by ${entry.by}${entry.as && entry.as !== "self" ? `, ${roles[entry.as]},` : ""} on `}
								{when.format(new Date(entry.at))}
							</p>
						</li>
					))}
				</ul>
			) : (
				<p className="text-muted-foreground">Nothing was changed yet.</p>
			)}
		</section>
	);
}
