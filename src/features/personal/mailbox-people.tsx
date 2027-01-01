import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { button, secondary } from "#/features/account/security";
import { mailNotices, notices } from "../notifications/catalog";
import { Bulk } from "./bulk";
import { Ending, NoticeGrid, SignatureEditor } from "./fields";
import type { Change } from "./model";
import {
	readMailboxPeople,
	saveForMany,
	savePersonal,
} from "./personal.functions";
import type { MailboxPerson } from "./personal.server";

const minor = "text-xs text-muted-foreground";

/** Who works in a mailbox, what they hear about it and how they sign. */
export function MailboxPeople({ box }: { box: { id: string; title: string } }) {
	const [picked, setPicked] = useState<string[]>([]);
	const anchor = useRef(-1);
	const { data, refetch, isError } = useQuery({
		queryKey: ["mailbox-people", box.id],
		queryFn: () => readMailboxPeople({ data: { mailboxId: box.id } }),
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: false,
	});
	if (isError) return <p role="alert">Could not load the people.</p>;
	if (!data) return <p>Loading…</p>;
	if (!data.length) return <p>Nobody has access to this mailbox.</p>;
	function pick(index: number, on: boolean, range: boolean) {
		if (!data) return;
		const from = range && anchor.current >= 0 ? anchor.current : index;
		const taken = data
			.slice(Math.min(from, index), Math.max(from, index) + 1)
			.map((p) => p.id);
		anchor.current = index;
		setPicked((old) => [
			...old.filter((id) => !taken.includes(id)),
			...(on ? taken : []),
		]);
	}
	const chosen = picked.filter((id) => data.some((p) => p.id === id));
	return (
		<div className="grid min-w-0 gap-3">
			<label>
				<input
					type="checkbox"
					checked={chosen.length === data.length}
					onChange={(e) =>
						setPicked(e.target.checked ? data.map((p) => p.id) : [])
					}
				/>{" "}
				Choose everybody
			</label>
			<Bulk
				userIds={chosen}
				signers={data.filter((p) => p.signs).map((p) => p.id)}
				mailbox={{ id: box.id, people: data }}
				done={refetch}
			/>
			<ul className="divide-y rounded-lg border">
				{data.map((person, index) => (
					<li key={person.id} className="flex min-w-0 items-start gap-2 p-3">
						<input
							type="checkbox"
							className="mt-1"
							aria-label={`Choose ${person.name}`}
							checked={picked.includes(person.id)}
							onChange={(e) =>
								pick(
									index,
									e.target.checked,
									(e.nativeEvent as MouseEvent).shiftKey === true,
								)
							}
						/>
						<Person boxId={box.id} person={person} refetch={refetch} />
					</li>
				))}
			</ul>
		</div>
	);
}

function Person({
	boxId,
	person,
	refetch,
}: {
	boxId: string;
	person: MailboxPerson;
	refetch: () => Promise<unknown>;
}) {
	const [open, setOpen] = useState(false);
	const [text, setText] = useState(person.signature);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const hears = person.notices.filter((n) => n.concerns);
	const on = hears.filter((n) => n.app);
	async function run(
		work: () => Promise<{ ok: true } | { ok: false; message: string }>,
	) {
		if (busy) return;
		setBusy(true);
		setMessage("");
		try {
			const answer = await work();
			setMessage(answer.ok ? "Saved." : answer.message);
			await refetch();
		} catch {
			setMessage("Could not save. Refresh and try again.");
		} finally {
			setBusy(false);
		}
	}
	const save = (change: Change) =>
		run(() =>
			savePersonal({
				data: { who: { userId: person.id, mailboxId: boxId }, change },
			}),
		);
	const turn = (on: boolean) =>
		run(() =>
			saveForMany({
				data: {
					userIds: [person.id],
					mailboxId: boxId,
					change: {
						kind: "notice",
						notices: mailNotices,
						channel: "both",
						on,
					},
				},
			}),
		);
	return (
		<div className="grid min-w-0 flex-1 gap-2">
			<div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
				<strong className="min-w-0 break-words">
					{person.name}
					{person.self && " (you)"}
				</strong>
				<span className={`${minor} min-w-0 flex-1 basis-48`}>
					{on.length
						? `Hears about: ${on
								.map(
									(n) =>
										`${notices[n.notice].title.toLowerCase()}${n.email ? " (also by email)" : ""}`,
								)
								.join("; ")}`
						: "Gets no notices of this mailbox"}
				</span>
				{hears.length > 0 && (
					<button
						type="button"
						className={secondary}
						disabled={busy}
						onClick={() => turn(!on.length)}
					>
						{on.length ? "Turn notices off" : "Turn notices on"}
					</button>
				)}
				<button
					type="button"
					className={secondary}
					aria-expanded={open}
					onClick={() => {
						setText(person.signature);
						setOpen(!open);
					}}
				>
					{open ? "Close" : person.signs ? "Notices and signature" : "Notices"}
				</button>
			</div>
			{message && <p role="status">{message}</p>}
			{open && (
				<div className="grid min-w-0 gap-4">
					<NoticeGrid
						label={`Notices of this mailbox for ${person.name}`}
						rows={hears}
						disabled={busy}
						turn={(notice, choice) =>
							save({ notices: [{ notice, ...choice, mailboxId: boxId }] })
						}
					/>
					{person.signs && (
						<div className="grid min-w-0 gap-2">
							<p>Signature of {person.name}, for all their mailboxes</p>
							<SignatureEditor
								start={person.signature}
								text={text}
								set={setText}
							/>
							<Ending
								text={text}
								ends={[
									{
										id: boxId,
										title: person.words.mailbox,
										template: person.template,
										words: person.words,
									},
								]}
							/>
							<button
								type="button"
								className={`${button} justify-self-start`}
								disabled={busy || text === person.signature}
								onClick={() => save({ signature: text })}
							>
								Save signature
							</button>
						</div>
					)}
					{person.self && (
						<Link
							to="/app/security"
							search={{ view: "notices" }}
							className={secondary}
						>
							All my settings
						</Link>
					)}
				</div>
			)}
		</div>
	);
}
