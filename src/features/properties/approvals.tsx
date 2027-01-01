import { IconX } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type Column, Listing } from "#/components/listing";
import { displayDay } from "#/features/ownership/model";
import { decide, listRequests } from "./approvals.functions";
import type { HomeRequest } from "./approvals.server";
import { button, field, link, primary } from "./editor";
import { ownRequest } from "./requests";

const key = ({ kind, id }: HomeRequest) => `${kind} ${id}`;
const day = (value: Date | string) =>
	new Date(value).toLocaleDateString("en-US", { dateStyle: "medium" });
const facts = (row: HomeRequest) => (
	<ul className="space-y-1">
		{row.facts.map((fact) => (
			<li key={fact} className="break-words">
				{fact}
			</li>
		))}
	</ul>
);
const columns: Column<HomeRequest>[] = [
	{ title: "Who asks", value: (row) => row.asker, opens: true },
	{
		title: "Home",
		value: (row) => row.home,
		show: (row) => row.home || "None",
	},
	{ title: "Asks for", value: (row) => row.asks, wide: true },
	{
		title: "What the records say",
		value: (row) => row.facts.join(" "),
		show: facts,
		wide: true,
	},
	{
		title: "Asked",
		value: (row) => new Date(row.askedAt).getTime(),
		show: (row) => day(row.askedAt),
		wide: true,
	},
];

/** Approve, or refuse with a reason that the person reads. */
function Decide({
	rows,
	done,
	children,
}: {
	rows: HomeRequest[];
	done: (message: string) => Promise<void>;
	children?: ReactNode;
}) {
	const [refusing, setRefusing] = useState(false);
	const [reason, setReason] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const n = rows.length > 1 ? ` ${rows.length}` : "";
	async function send(decision: "approve" | "refuse") {
		setBusy(true);
		setError("");
		try {
			const result = await decide({
				data: {
					requests: rows.map(({ kind, id }) => ({ kind, id })),
					decision,
					...(decision === "refuse" ? { reason } : {}),
				},
			});
			setRefusing(false);
			setReason("");
			await done(
				[
					result.done &&
						`${result.done} ${decision === "approve" ? "approved" : "refused"}. ${result.done === 1 ? "The person gets a notice." : "Each person gets a notice."}`,
					...result.failed.map(({ home, message }) =>
						[home, message].filter(Boolean).join(": "),
					),
				]
					.filter(Boolean)
					.join(" "),
			);
		} catch {
			setError("Could not confirm. Refresh before you try again.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<fieldset
			disabled={busy || !rows.length}
			className="flex min-w-0 flex-wrap items-end gap-2 text-sm"
		>
			{children}
			{refusing && rows.length ? (
				<form
					className="flex min-w-0 flex-1 flex-wrap items-end gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						void send("refuse");
					}}
				>
					<label className="min-w-56 flex-1">
						Reason, which the person reads
						<input
							className={field}
							required
							maxLength={500}
							value={reason}
							// biome-ignore lint/a11y/noAutofocus: the button before asked for it
							autoFocus
							onChange={(event) => setReason(event.target.value)}
						/>
					</label>
					<button type="submit" className={primary}>
						Refuse{n}
					</button>
					<button
						type="button"
						className={button}
						onClick={() => setRefusing(false)}
					>
						Cancel
					</button>
				</form>
			) : (
				<>
					<button
						type="button"
						className={primary}
						onClick={() => void send("approve")}
					>
						Approve{n}
					</button>
					<button
						type="button"
						className={button}
						onClick={() => setRefusing(true)}
					>
						Refuse{n}…
					</button>
				</>
			)}
			{error && (
				<p role="alert" className="basis-full text-destructive">
					{error}
				</p>
			)}
		</fieldset>
	);
}

const Facts = ({ row }: { row: HomeRequest }) => (
	<dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr] [&_dt]:text-muted-foreground">
		<dt>Who asks</dt>
		<dd className="break-words font-medium">{row.asker}</dd>
		<dt>Home</dt>
		<dd className="break-words font-medium">{row.home || "None"}</dd>
		<dt>Asks for</dt>
		<dd>{row.asks}</dd>
		<dt>What the records say</dt>
		<dd>{facts(row)}</dd>
		<dt>Asked</dt>
		<dd>
			{day(row.askedAt)}
			{row.endsOn &&
				` · Decide before ${displayDay(row.endsOn)}, when the invitation ends`}
		</dd>
	</dl>
);

/** Every request about a home or its people that waits for the board. */
export function Approvals({ scope }: { scope: string }) {
	const client = useQueryClient();
	const [chosen, setChosen] = useState<string[]>([]);
	const [message, setMessage] = useState("");
	const query = useQuery({
		queryKey: ["approvals", scope],
		queryFn: () => listRequests(),
		gcTime: 0,
		refetchInterval: 60000,
		retry: false,
	});
	if (query.isError)
		return <p role="alert">Requests unavailable. Refresh to try again.</p>;
	if (!query.data) return <p role="status">Loading requests…</p>;
	const open = query.data.filter((row) => !row.own);
	const own = query.data.filter((row) => row.own);
	const selected = open.filter((row) => chosen.includes(key(row)));
	async function done(text: string) {
		setMessage(text);
		setChosen([]);
		await Promise.all(
			["approvals", "menu", "property-register"].map((name) =>
				client.invalidateQueries({ queryKey: [name] }),
			),
		);
	}
	return (
		<div className="min-w-0 space-y-5">
			<output
				aria-live="polite"
				className="block text-sm font-medium empty:hidden"
			>
				{message}
			</output>
			<section className="min-w-0 space-y-3">
				<h2 className="text-base font-semibold">
					To approve{" "}
					<span className="font-normal text-muted-foreground tabular-nums">
						{open.length}
					</span>
				</h2>
				{open.length > 0 && (
					<Decide rows={selected} done={done}>
						<label className="mr-auto flex min-h-9 items-center gap-2">
							<input
								type="checkbox"
								checked={selected.length === open.length}
								onChange={(event) =>
									setChosen(event.target.checked ? open.map(key) : [])
								}
							/>
							{selected.length
								? `${selected.length} of ${open.length} chosen`
								: `Choose all ${open.length}`}
						</label>
					</Decide>
				)}
				<Listing
					label="Requests to approve"
					rows={open}
					columns={columns}
					id={key}
					sort={{ by: "Asked" }}
					empty="No request waits for you."
					pick={{
						ids: chosen,
						change: setChosen,
						can: () => true,
						name: (row) => `${row.asker}, ${row.home || row.asks}`,
					}}
					detail={(row) => (
						<div className="space-y-3 border-b pb-4">
							<Facts row={row} />
							<div className="flex flex-wrap items-end gap-3">
								<Decide key={key(row)} rows={[row]} done={done} />
								<Link
									to="/app/properties"
									search={
										row.kind === "home"
											? { property: row.about }
											: { person: row.about }
									}
									className={`${link} py-2`}
								>
									{row.kind === "home" ? "Open the home" : "Open the person"}
								</Link>
							</div>
						</div>
					)}
				/>
			</section>
			{own.length > 0 && (
				<section className="min-w-0 space-y-3">
					<h2 className="text-base font-semibold">Your own</h2>
					<p className="text-sm text-muted-foreground">{ownRequest}</p>
					<div className="divide-y border-y">
						{own.map((row) => (
							<div key={key(row)} className="py-3">
								<Facts row={row} />
							</div>
						))}
					</div>
				</section>
			)}
		</div>
	);
}

/** The same over the page one is on. */
export function ApprovalsSheet({
	scope,
	close,
}: {
	scope: string;
	close: () => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => dialog.current?.showModal(), []);
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it
		<dialog
			ref={dialog}
			aria-label="Approvals"
			className="mr-0 ml-auto h-dvh max-h-none w-[min(100vw,60rem)] max-w-none border-l bg-background p-4 text-foreground backdrop:bg-black/40"
			onClose={close}
			onClick={(event) => {
				if (event.target === dialog.current) dialog.current.close();
			}}
		>
			<div className="mb-4 flex items-center justify-between gap-2">
				<h1 className="text-xl font-semibold">Approvals</h1>
				<button
					type="button"
					className="icon-button"
					aria-label="Close"
					title="Close"
					onClick={() => dialog.current?.close()}
				>
					<IconX size={18} aria-hidden />
				</button>
			</div>
			<Approvals scope={scope} />
		</dialog>
	);
}
