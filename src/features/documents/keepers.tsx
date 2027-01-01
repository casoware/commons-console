import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useRef, useState } from "react";
import { toast } from "sonner";
import {
	listDocumentKeepers,
	openEarlierEvidence,
	type readOptions,
	reassignDocuments,
} from "./documents.functions";
import { type EvidenceKind, type KeeperInput, shared } from "./input";
import { button, card, field, primary } from "./styles";
import { evidenceNames, heldBy, sharedKeeper } from "./words";

type Offices = Awaited<ReturnType<typeof readOptions>>["offices"];

// For the administrator. Moves documents between offices, so none is left
// behind when an office is retired or loses its document rights.
export function Keepers({ offices }: { offices: Offices }) {
	const client = useQueryClient();
	const [open, setOpen] = useState(false);
	const [filter, setFilter] = useState<KeeperInput>({ page: 0 });
	const [chosen, setChosen] = useState<string[]>([]);
	const [busy, setBusy] = useState(false);
	const last = useRef<number>(undefined);
	const query = useQuery({
		queryKey: ["documents", "keepers", filter],
		queryFn: () => listDocumentKeepers({ data: filter }),
		enabled: open,
		gcTime: 0,
		retry: false,
	});
	const rows = query.data?.rows ?? [];
	function show(next: KeeperInput) {
		setFilter(next);
		setChosen([]);
		last.current = undefined;
	}
	function search(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const values = new FormData(event.currentTarget);
		show({
			page: 0,
			query: String(values.get("name")).trim() || undefined,
			office: String(values.get("office")) || undefined,
		});
	}
	function toggle(index: number, checked: boolean, range: boolean) {
		const from = range && last.current !== undefined ? last.current : index;
		const ids = rows
			.slice(Math.min(from, index), Math.max(from, index) + 1)
			.map((row) => row.documentId);
		last.current = index;
		setChosen((current) =>
			checked
				? [...new Set([...current, ...ids])]
				: current.filter((id) => !ids.includes(id)),
		);
	}
	async function follow(kind: EvidenceKind) {
		setBusy(true);
		try {
			const result = await openEarlierEvidence({ data: { kind } });
			if (!result.ok) {
				toast.error(result.message);
				return;
			}
			await client.invalidateQueries({ queryKey: ["documents"] });
			toast.success("Evidence follows its records.");
		} catch {
			toast.error("The change was not saved. Refresh and try again.");
		} finally {
			setBusy(false);
		}
	}
	async function move(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const target = String(new FormData(event.currentTarget).get("target"));
		setBusy(true);
		try {
			const result = await reassignDocuments({
				data: {
					documentIds: chosen,
					officeId: target === shared ? null : target,
				},
			});
			if (!result.ok) {
				toast.error(result.message);
				return;
			}
			setChosen([]);
			await client.invalidateQueries({ queryKey: ["documents"] });
			toast.success("Documents moved.");
		} catch {
			toast.error("The change was not saved. Refresh and try again.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<details
			className={card}
			onToggle={(event) => setOpen(event.currentTarget.open)}
		>
			<summary className="cursor-pointer font-medium">
				Which office keeps each document
			</summary>
			<form
				onSubmit={search}
				className="grid min-w-0 items-end gap-2 sm:grid-cols-[1fr_1fr_auto]"
			>
				<label>
					File name
					<input name="name" type="search" maxLength={256} className={field} />
				</label>
				<label>
					Kept by
					<select name="office" className={field}>
						<option value="">Any office</option>
						<option value="held">{heldBy}</option>
						<option value="unattended">Nobody in office now</option>
						<option value={shared}>{sharedKeeper}</option>
						{offices.map((office) => (
							<option key={office.id} value={office.id}>
								{office.title}
							</option>
						))}
					</select>
				</label>
				<button type="submit" className={button}>
					Show
				</button>
			</form>
			{query.isError ? (
				<p role="alert">Documents unavailable. Refresh to try again.</p>
			) : !query.data ? (
				<p role="status">Loading documents…</p>
			) : (
				<>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<label className="inline-flex items-center gap-2">
							<input
								type="checkbox"
								checked={rows.length > 0 && chosen.length === rows.length}
								disabled={!rows.length}
								onChange={(event) =>
									setChosen(
										event.target.checked
											? rows.map((row) => row.documentId)
											: [],
									)
								}
							/>
							Select this page
						</label>
						<p>
							{query.data.total}{" "}
							{query.data.total === 1 ? "document" : "documents"}
						</p>
					</div>
					<ul className="divide-y">
						{rows.map((row, index) => (
							<li key={row.documentId}>
								<label className="flex items-start gap-2 py-2">
									<input
										type="checkbox"
										className="mt-1"
										checked={chosen.includes(row.documentId)}
										onChange={(event) =>
											toggle(
												index,
												event.target.checked,
												(event.nativeEvent as MouseEvent).shiftKey === true,
											)
										}
									/>
									<span className="min-w-0 [overflow-wrap:anywhere]">
										{row.name}
										<span className="block text-muted-foreground">
											{row.held
												? `${heldBy} can open it: ${row.author}${row.office ? ` · Uploaded for ${row.office}` : ""}`
												: `Kept by ${row.office ?? sharedKeeper.toLowerCase()}${row.unattended ? " · Nobody can manage it there now" : ""}`}
										</span>
									</span>
								</label>
							</li>
						))}
					</ul>
					<form
						onSubmit={move}
						className="flex min-w-0 flex-wrap items-end gap-2"
					>
						<label className="min-w-0 flex-1 basis-52">
							Move to
							<select name="target" required className={field} defaultValue="">
								<option value="" disabled>
									Choose an office
								</option>
								<option value={shared}>{sharedKeeper}</option>
								{offices
									.filter((office) => office.keeps)
									.map((office) => (
										<option key={office.id} value={office.id}>
											{office.title}
										</option>
									))}
							</select>
						</label>
						<button
							type="submit"
							className={primary}
							disabled={busy || !chosen.length}
						>
							{chosen.length ? `Move ${chosen.length}` : "Move"}
						</button>
					</form>
					{query.data.evidence.length > 0 && (
						<section className="space-y-2 border-t pt-3">
							<h3 className="font-medium">Earlier evidence</h3>
							<p>
								Only the person who added each file can open it. You can open a
								kind to everyone who may see its records.
							</p>
							<ul className="divide-y">
								{query.data.evidence.map(
									(row) =>
										row.kind && (
											<li
												key={row.kind}
												className="flex flex-wrap items-center justify-between gap-2 py-2"
											>
												{evidenceNames[row.kind]} · {row.count}
												<button
													type="button"
													className={button}
													disabled={busy}
													aria-label={`Let ${evidenceNames[row.kind].toLowerCase()} evidence follow its records`}
													onClick={() => row.kind && follow(row.kind)}
												>
													Follow the records
												</button>
											</li>
										),
								)}
							</ul>
						</section>
					)}
					{(filter.page > 0 ||
						query.data.total > (filter.page + 1) * query.data.size) && (
						<div className="flex items-center justify-end gap-3">
							<button
								type="button"
								className={button}
								disabled={filter.page === 0}
								onClick={() => show({ ...filter, page: filter.page - 1 })}
							>
								Previous
							</button>
							<span>Page {filter.page + 1}</span>
							<button
								type="button"
								className={button}
								disabled={
									query.data.total <= (filter.page + 1) * query.data.size
								}
								onClick={() => show({ ...filter, page: filter.page + 1 })}
							>
								Next
							</button>
						</div>
					)}
				</>
			)}
		</details>
	);
}
