import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useKeys } from "#/components/split-view";
import { secondary } from "#/features/account/security";
import {
	Assignee,
	age,
	type Inbox,
	minor,
	stamp,
	states,
	type Update,
} from "./view";

type Row = Inbox["rows"][number];
/** The conversations of a folder. Shift picks everything in between. */
export function ConversationList({
	data,
	me,
	current,
	open,
	update,
}: {
	data: Inbox;
	me: string;
	current?: string;
	open: (id: string) => void;
	update: Update;
}) {
	const { rows, people, about, available } = data;
	const [chosen, setChosen] = useState<Set<string>>(new Set());
	const anchor = useRef<number | null>(null);
	const list = useRef<HTMLUListElement>(null);
	const shown = rows.map((t) => t.id).join();
	// What left the folder is no longer chosen, because nobody sees that it is.
	useEffect(() => {
		const here = new Set(shown.split(","));
		setChosen((old) =>
			[...old].every((id) => here.has(id))
				? old
				: new Set([...old].filter((id) => here.has(id))),
		);
	}, [shown]);
	function choose(index: number, on: boolean, range: boolean) {
		const from = range ? (anchor.current ?? index) : index;
		const next = new Set(chosen);
		for (const t of rows.slice(
			Math.min(from, index),
			Math.max(from, index) + 1,
		))
			if (on) next.add(t.id);
			else next.delete(t.id);
		if (!range) anchor.current = index;
		setChosen(next);
	}
	function walk(event: KeyboardEvent<HTMLInputElement>, index: number) {
		const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
		if (!step) return;
		event.preventDefault();
		const next = index + step;
		const box =
			list.current?.querySelectorAll<HTMLInputElement>("input[data-thread]")[
				next
			];
		if (!box) return;
		box.focus();
		if (event.shiftKey) {
			if (!chosen.has(rows[index].id)) anchor.current = index;
			choose(next, true, true);
		}
	}
	// Without an open conversation, either key opens the first one.
	const at = rows.findIndex((t) => t.id === current);
	const step = (by: number) => {
		const next = rows[at < 0 ? 0 : at + by];
		if (next) open(next.id);
	};
	useKeys({ j: () => step(1), k: () => step(-1) });
	const picked = rows.filter((t) => chosen.has(t.id));
	const change = async (more: {
		assignedTo?: string | null;
		state?: Row["state"];
	}) => {
		if (
			await update({
				kind: "triage",
				threadIds: picked.map((t) => t.id),
				...more,
			})
		)
			setChosen(new Set());
	};
	// The list of people belongs to one mailbox.
	const one = picked.every((t) => t.mailboxId === about);
	const many = available.filter((b) => b.view).length > 1;
	return (
		<>
			{rows.length > 0 && (
				<div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1 text-sm">
					<label className={minor}>
						<input
							type="checkbox"
							className="mr-2 align-middle"
							checked={picked.length === rows.length}
							ref={(box) => {
								if (box)
									box.indeterminate =
										picked.length > 0 && picked.length < rows.length;
							}}
							onChange={(e) =>
								setChosen(
									new Set(e.target.checked ? rows.map((t) => t.id) : []),
								)
							}
						/>
						{picked.length ? `${picked.length} selected` : "Select all"}
					</label>
					{picked.length > 0 && (
						<fieldset className="flex min-w-0 flex-wrap items-center gap-2">
							<legend className="sr-only">
								Change the selected conversations
							</legend>
							{one && people.some((p) => p.eligible) && (
								<Assignee
									slim
									label="Assign to"
									people={people.filter((p) => p.eligible)}
									blank="Assign to"
									value=""
									pick={(assignedTo) => assignedTo && change({ assignedTo })}
								/>
							)}
							<select
								aria-label="Status"
								className="field"
								value=""
								onChange={(e) =>
									change({ state: e.target.value as Row["state"] })
								}
							>
								<option value="" disabled>
									Status
								</option>
								{Object.entries(states).map(([id, title]) => (
									<option key={id} value={id}>
										{title}
									</option>
								))}
							</select>
							<button
								type="button"
								className={secondary}
								onClick={() => change({ assignedTo: me })}
							>
								Assign to me
							</button>
							<button
								type="button"
								className={secondary}
								onClick={() => change({ assignedTo: null })}
							>
								Unassign
							</button>
							{!one && (
								<p className={minor}>Select one mailbox to assign to others.</p>
							)}
						</fieldset>
					)}
				</div>
			)}
			<ul ref={list} className="min-w-0">
				{rows.map((t, index) => (
					<li
						key={t.id}
						className={`flex min-w-0 items-start border-b border-l-3 ${current === t.id ? "border-l-primary bg-muted" : "border-l-transparent hover:bg-muted/60"}`}
					>
						<input
							type="checkbox"
							data-thread
							className="mt-3 ml-2.5"
							aria-label={`Select ${t.subject}`}
							checked={chosen.has(t.id)}
							onKeyDown={(e) => walk(e, index)}
							onChange={(e) =>
								choose(
									index,
									e.target.checked,
									(e.nativeEvent as MouseEvent).shiftKey === true,
								)
							}
						/>
						<button
							type="button"
							aria-pressed={current === t.id}
							className="min-w-0 flex-1 px-2.5 py-2 text-left text-sm focus-visible:-outline-offset-2"
							onClick={() => open(t.id)}
						>
							<span className="flex min-w-0 items-baseline justify-between gap-2">
								<span
									className={`min-w-0 truncate ${t.unread ? "font-semibold" : ""}`}
								>
									{t.party ?? "No sender"}
								</span>
								<time
									className={`${minor} shrink-0`}
									title={stamp(t.lastMessageAt)}
									suppressHydrationWarning
								>
									{age(t.lastMessageAt)}
								</time>
							</span>
							<span
								className={`line-clamp-2 break-words ${t.unread ? "font-semibold" : ""}`}
							>
								{t.unread && (
									<>
										<span
											aria-hidden
											className="mr-1.5 inline-block size-2 rounded-full bg-primary"
										/>
										<span className="sr-only">Unread. </span>
									</>
								)}
								{t.subject}
							</span>
							{t.begins && (
								<span className="line-clamp-1 break-all text-xs">
									{t.begins}
								</span>
							)}
							<span className={`${minor} block truncate`}>
								{[
									many && available.find((b) => b.id === t.mailboxId)?.title,
									states[t.state],
									t.assignee && t.taken
										? t.assignedTo === me
											? "You"
											: t.assignee
										: t.assignee
											? `Unassigned, ${t.assignee} can no longer answer`
											: "Unassigned",
									t.priority && "Priority",
									t.tags.join(", "),
									t.followUp && `Follow up ${stamp(t.followUp)}`,
								]
									.filter(Boolean)
									.join(" · ")}
							</span>
						</button>
					</li>
				))}
			</ul>
		</>
	);
}
