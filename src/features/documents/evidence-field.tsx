import { type ChangeEvent, useEffect, useRef, useState } from "react";
import type { EvidenceKind } from "./input";

type Choice = { id: string; name: string; version: number };
const refusals: Record<number, string> = {
	400: "Use a file with a plain name that is not empty.",
	403: "You cannot add evidence to this kind of record.",
	413: "Use a file of 16 MiB or less.",
};

// Chooses the evidence for a record, and adds a new file as evidence for that
// kind of record. Such a file never enters the document library.
export function EvidenceField({
	kind,
	label,
	name,
	empty,
	options,
	earlier,
	value = "",
	required,
	className,
	onFile,
}: {
	kind: EvidenceKind;
	label: string;
	name: string;
	empty: string;
	options: Choice[];
	// An attachment the person cannot open still has to stay selected.
	earlier?: { id: string; label: string };
	value?: string;
	required?: boolean;
	className: string;
	// A file from this computer, before it is stored.
	onFile?: (file: File) => void;
}) {
	const select = useRef<HTMLSelectElement>(null);
	const [added, setAdded] = useState<Choice[]>([]);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const latest = added.at(-1)?.id;
	useEffect(() => {
		if (latest && select.current) select.current.value = latest;
	}, [latest]);
	async function add(event: ChangeEvent<HTMLInputElement>) {
		const field = event.currentTarget;
		const file = field.files?.[0];
		if (!file) return;
		onFile?.(file);
		setBusy(true);
		setMessage("Uploading…");
		try {
			const response = await fetch("/api/documents", {
				method: "POST",
				body: file,
				headers: {
					"X-File-Name": encodeURIComponent(file.name),
					"X-Evidence": kind,
				},
			});
			if (!response.ok) {
				setMessage(
					refusals[response.status] ?? "Upload failed. Refresh and try again.",
				);
				return;
			}
			const saved: { versionId: string; version: number } =
				await response.json();
			setAdded((rows) => [
				...rows,
				{ id: saved.versionId, name: file.name, version: saved.version },
			]);
			setMessage("Added and selected.");
		} catch {
			setMessage("Upload failed. Refresh and try again.");
		} finally {
			field.value = "";
			setBusy(false);
		}
	}
	const rows = [
		...added.filter((row) => !options.some((option) => option.id === row.id)),
		...options,
	];
	return (
		<div className="grid min-w-0 content-start gap-1">
			<label>
				{label}
				<select
					ref={select}
					name={name}
					required={required}
					defaultValue={value}
					className={className}
				>
					<option value="">{empty}</option>
					{earlier && !rows.some((row) => row.id === earlier.id) && (
						<option value={earlier.id}>{earlier.label}</option>
					)}
					{rows.map((row) => (
						<option key={row.id} value={row.id}>
							{row.name} · v{row.version}
						</option>
					))}
				</select>
			</label>
			<input
				type="file"
				aria-label={`Add a file as ${label.toLowerCase()}`}
				title="Opens for people who can see this record, not for everyone who manages documents"
				className="w-full min-w-0 text-xs"
				disabled={busy}
				onChange={add}
			/>
			<p role="status" className="text-xs empty:hidden">
				{message}
			</p>
		</div>
	);
}
