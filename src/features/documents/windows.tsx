// The windows of the library. Each asks for one change.
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Dialog } from "#/components/dialog";
import { at } from "./address";
import { type Audience, audienceWords } from "./audience";
import { AudienceMark } from "./audience-mark";
import { fits, type Load, useDesk, type Window } from "./desk";
import {
	changeDocumentAudience,
	reviewDocumentAudience,
} from "./documents.functions";
import { button, count, primary } from "./styles";

export function Windows() {
	const { window } = useDesk();
	switch (window?.kind) {
		case "create":
			return <Naming key="create" title="New folder" verb="Create" />;
		case "rename":
			return (
				<Naming
					key={window.id}
					title={`Rename ${window.folder ? "folder" : "document"}`}
					verb="Rename"
				/>
			);
		case "move":
			return <Move load={window.load} />;
		case "remove":
			return <Remove />;
		case "audience":
			return <ChangeAudience to={window.to} what={window.what} />;
		default:
			return null;
	}
}
const Cancel = ({ close }: { close: () => void }) => (
	<button type="button" className={button} onClick={close}>
		Cancel
	</button>
);

function Naming({ title, verb }: { title: string; verb: string }) {
	const { window, change, close } = useDesk();
	const [busy, setBusy] = useState(false);
	const before = window?.kind === "rename" ? window.name : "";
	const field = useRef<HTMLInputElement>(null);
	// The ending says what kind of file it is, so typing leaves it alone.
	const end =
		window?.kind === "rename" && !window.folder && before.lastIndexOf(".") > 0
			? before.lastIndexOf(".")
			: before.length;
	useEffect(() => {
		field.current?.focus();
		field.current?.setSelectionRange(0, end);
	}, [end]);
	async function save(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const name = String(new FormData(event.currentTarget).get("name")).trim();
		if (name === before) return close();
		setBusy(true);
		const done =
			window?.kind === "rename"
				? await change({ action: "rename", id: window.id, name })
				: window?.kind === "create" &&
					(await change(
						{ action: "create", parentId: window.parentId, name },
						`Folder “${name}” created. Only the board can see it.`,
					));
		setBusy(false);
		if (done) close();
	}
	return (
		<Dialog title={title} close={close}>
			<form onSubmit={save} className="space-y-4">
				<label className="block">
					Name
					<input
						ref={field}
						name="name"
						className="field block w-full"
						defaultValue={before}
						required
						maxLength={200}
						pattern="[^\\\/]*\S[^\\\/]*"
						title="Any name without a slash"
					/>
				</label>
				<div className="flex justify-end gap-2">
					<Cancel close={close} />
					<button type="submit" className={primary} disabled={busy}>
						{verb}
					</button>
				</div>
			</form>
		</Dialog>
	);
}

/** The same as dragging, for the keyboard and for a phone. */
function Move({ load }: { load: Load }) {
	const { data, move, close } = useDesk();
	const [to, setTo] = useState<string>();
	const [busy, setBusy] = useState(false);
	const depth = (id: string | null): number => {
		const place = data.tree.find((one) => one.id === id);
		return place ? 1 + depth(place.parentId) : 0;
	};
	const one = [...load.folders, ...load.documents];
	return (
		<Dialog
			title={`Move ${one.length === 1 ? one[0].name : count(one.length, "item")}`}
			close={close}
		>
			<form
				className="space-y-4"
				onSubmit={async (event) => {
					event.preventDefault();
					if (to === undefined) return;
					setBusy(true);
					const done = await move(load, to || null);
					setBusy(false);
					if (done) close();
				}}
			>
				<fieldset className="max-h-[50dvh] overflow-y-auto rounded-lg border">
					<legend className="sr-only">Move to</legend>
					{[null, ...data.tree].map((place) => {
						const allowed = fits(data.tree, load, place?.id ?? null);
						return (
							<label
								key={place?.id ?? ""}
								className={`flex min-h-9 items-center gap-2 px-3 py-1 ${allowed ? "hover:bg-muted" : "opacity-50"}`}
								style={{
									paddingLeft: `${0.75 + depth(place?.id ?? null) * 1.25}rem`,
								}}
							>
								<input
									type="radio"
									name="to"
									value={place?.id ?? ""}
									checked={to === (place?.id ?? "")}
									disabled={!allowed}
									onChange={(event) => setTo(event.target.value)}
								/>
								<span className="min-w-0 flex-1 break-words">
									{place?.name ?? "All documents"}
								</span>
								{place && <AudienceMark audience={place.audience} />}
							</label>
						);
					})}
				</fieldset>
				<p>
					Moving does not change who can open anything. What is Board stays
					Board, in a public folder too.
				</p>
				<div className="flex justify-end gap-2">
					<Cancel close={close} />
					<button
						type="submit"
						className={primary}
						disabled={busy || to === undefined}
					>
						Move
					</button>
				</div>
			</form>
		</Dialog>
	);
}

function Remove() {
	const { data, window, change, close } = useDesk();
	const navigate = useNavigate();
	const [busy, setBusy] = useState(false);
	if (window?.kind !== "remove") return null;
	const { folder } = window;
	return (
		<Dialog title={`Remove the folder ${folder.name}?`} close={close}>
			<p>Only an empty folder can be removed. No document goes with it.</p>
			<div className="mt-4 flex justify-end gap-2">
				<Cancel close={close} />
				<button
					type="button"
					className={primary}
					disabled={busy}
					onClick={async () => {
						setBusy(true);
						const done = await change(
							{ action: "remove", id: folder.id },
							"Folder removed.",
						);
						setBusy(false);
						if (!done) return;
						close();
						void navigate(
							at(
								data.tree.find((one) => one.id === folder.parentId)?.path ?? "",
							),
						);
					}}
				>
					Remove folder
				</button>
			</div>
		</Dialog>
	);
}

const effect: Record<Audience, string> = {
	public: "everybody, on the public website and without an account",
	member: "every member with an approved home",
	board: "nobody but the board",
};
/** Shows what opens or closes, by name, and asks before it happens. */
function ChangeAudience({
	to,
	what,
}: {
	to: Audience;
	what: Extract<Window, { kind: "audience" }>["what"];
}) {
	const { close, refresh, scope } = useDesk();
	const [inside, setInside] = useState(false);
	const [busy, setBusy] = useState(false);
	const input = { audience: to, ...what, inside: !!what.folderId && inside };
	const { data, isError, refetch } = useQuery({
		queryKey: ["documents", "audience", scope, input],
		queryFn: () => reviewDocumentAudience({ data: input }),
		gcTime: 0,
		retry: false,
	});
	const { name } = audienceWords[to];
	const total = data ? data.opens + data.closes : 0;
	async function confirm() {
		if (!data) return;
		setBusy(true);
		try {
			const result = await changeDocumentAudience({
				data: { ...input, digest: data.digest },
			});
			if (!result.ok) {
				toast.error(result.message);
				await refetch();
				return;
			}
			await refresh();
			toast.success(
				data.folder
					? `The folder is ${name} now${total ? `, with ${count(total, "document")}` : ""}.`
					: `${count(total, "document")} ${total === 1 ? "is" : "are"} ${name} now.`,
			);
			close();
		} catch {
			toast.error("The change was not saved. Refresh and try again.");
		} finally {
			setBusy(false);
		}
	}
	const subject = data?.folder ? "the folder" : count(total, "document");
	return (
		<Dialog
			title={data?.folder ? `${data.folder.name}: ${name}` : `Make it ${name}`}
			close={close}
		>
			{isError ? (
				<p role="alert">
					You cannot change this as you act now, or it changed. Close this and
					look again.
				</p>
			) : !data ? (
				<p role="status">Looking up what this changes…</p>
			) : (
				<div className="space-y-4">
					{data.folder && (
						<>
							<p>
								{to === "board"
									? "Only the board will see this folder in the library."
									: `The name of this folder becomes visible to ${effect[to]}, as soon as something in it is open to them.`}
							</p>
							<label className="flex items-start gap-2">
								<input
									type="checkbox"
									className="mt-0.5 size-4"
									checked={inside}
									onChange={(event) => setInside(event.target.checked)}
								/>
								<span>
									Also change what is in it and is{" "}
									{audienceWords[data.folder.from].name} like the folder is now.
									Anything that was set apart stays as it is.
								</span>
							</label>
						</>
					)}
					<p
						role="status"
						className={`rounded-lg px-3 py-2 ${data.opens ? "alert-bar font-medium" : "bg-muted"}`}
					>
						{data.opens > 0 &&
							`This opens ${count(data.opens, "document")} to ${effect[to]}.`}
						{data.opens > 0 && data.closes > 0 && " "}
						{data.closes > 0 &&
							(to === "board"
								? `This closes ${count(data.closes, "document")} to everybody but the board.`
								: `This closes ${count(data.closes, "document")} to the public. Members can still open ${data.closes === 1 ? "it" : "them"}.`)}
						{!total &&
							(data.folder
								? "No document changes. What is in the folder stays as it is."
								: "Nothing changes. This is how it is now.")}
						{data.folders > 0 &&
							` ${count(data.folders, "folder")} in it ${data.folders === 1 ? "changes" : "change"} too.`}
					</p>
					{data.documents.length > 0 && (
						<ul className="max-h-60 divide-y overflow-y-auto rounded-lg border">
							{data.documents.map((row, index) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: names repeat and the list does not change
								<li key={index} className="flex gap-2 px-3 py-1.5">
									<AudienceMark audience={row.from} />
									<span className="min-w-0 flex-1 break-words">
										{row.name}
										{row.draft && to !== "board" && (
											<span className="block text-muted-foreground">
												Version {row.version}. A newer version stays with the
												board.
											</span>
										)}
										{row.later && to !== "board" && (
											<span className="block text-muted-foreground">
												Outside its dates now, so nobody else can open it yet.
											</span>
										)}
									</span>
								</li>
							))}
							{total > data.documents.length && (
								<li className="px-3 py-1.5">
									And {total - data.documents.length} more
								</li>
							)}
						</ul>
					)}
					<div className="flex justify-end gap-2">
						<Cancel close={close} />
						<button
							type="button"
							className={primary}
							disabled={
								busy ||
								(!total && data.folder?.from === to) ||
								(!total && !data.folder)
							}
							onClick={confirm}
						>
							Make {subject} {name}
							{data.folder && total > 0 && `, with ${count(total, "document")}`}
						</button>
					</div>
				</div>
			)}
		</Dialog>
	);
}
