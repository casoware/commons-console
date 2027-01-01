import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { changeRelease, listOtherReleases } from "./documents.functions";
import type { OpenReleasesInput } from "./input";
import { button, card, field, primary } from "./styles";
import { audienceNames } from "./words";

type Row = Awaited<ReturnType<typeof listOtherReleases>>["rows"][number];

function Stop({ row }: { row: Row }) {
	const client = useQueryClient();
	const [busy, setBusy] = useState(false);
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const reason = String(
			new FormData(event.currentTarget).get("reason"),
		).trim();
		if (!reason) {
			toast.error("Give a reason. Whoever keeps the document sees it.");
			return;
		}
		setBusy(true);
		try {
			const result = await changeRelease({
				data: {
					action: "withdraw",
					versionId: row.versionId,
					releaseId: row.id,
					reason,
				},
			});
			if (!result.ok) {
				toast.error(result.message);
				return;
			}
			await client.invalidateQueries({ queryKey: ["documents"] });
			toast.success("Release withdrawn.");
		} catch {
			toast.error("The change was not saved. Refresh and try again.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<li className="space-y-2 py-3 [overflow-wrap:anywhere]">
			<div>
				<strong>{row.name}</strong> · Version {row.version}
				<p>Can be opened by: {audienceNames[row.audience]}</p>
				<p className="text-muted-foreground">
					{row.keeper ? `Kept by ${row.keeper}` : "Not with an office yet"}
					{row.publishedAt &&
						` · Published ${new Date(row.publishedAt).toLocaleDateString("en-US")}`}
				</p>
			</div>
			<details>
				<summary
					className="cursor-pointer font-medium"
					aria-label={`Withdraw ${row.name} from ${audienceNames[row.audience]}`}
				>
					Withdraw
				</summary>
				<form
					onSubmit={submit}
					className="mt-2 flex min-w-0 flex-wrap items-end gap-2"
				>
					<label className="min-w-0 flex-1 basis-52">
						Reason, shown to {row.keeper ?? "the person who uploaded it"}
						<input name="reason" required maxLength={500} className={field} />
					</label>
					<button type="submit" className={primary} disabled={busy}>
						Withdraw release
					</button>
				</form>
			</details>
			{row.readable && (
				<a
					className={button}
					href={`/api/documents?version=${row.versionId}`}
					download
				>
					Download
				</a>
			)}
		</li>
	);
}

// An emergency stop for releases that another office made. Only that office
// can publish the file again.
export function OtherReleases({ officeId }: { officeId: string }) {
	const [open, setOpen] = useState(false);
	const [filter, setFilter] = useState<OpenReleasesInput>({ page: 0 });
	const query = useQuery({
		queryKey: ["documents", "other-releases", officeId, filter],
		queryFn: () => listOtherReleases({ data: filter }),
		enabled: open,
		gcTime: 0,
		retry: false,
	});
	const data = query.data;
	return (
		<details
			className={card}
			onToggle={(event) => {
				if (event.target === event.currentTarget)
					setOpen(event.currentTarget.open);
			}}
		>
			<summary className="cursor-pointer font-medium">
				Withdraw another office's release
			</summary>
			<form
				className="flex min-w-0 flex-wrap items-end gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					const text = String(
						new FormData(event.currentTarget).get("name"),
					).trim();
					setFilter({ page: 0, query: text || undefined });
				}}
			>
				<label className="min-w-0 flex-1 basis-52">
					File name
					<input name="name" type="search" maxLength={256} className={field} />
				</label>
				<button type="submit" className={button}>
					Show
				</button>
			</form>
			{query.isError ? (
				<p role="alert">Documents unavailable. Refresh to try again.</p>
			) : !data ? (
				<p role="status">Loading releases…</p>
			) : (
				<>
					<p>
						{data.total} {data.total === 1 ? "release" : "releases"}
					</p>
					<ul className="divide-y">
						{data.rows.map((row) => (
							<Stop key={row.id} row={row} />
						))}
					</ul>
					{(filter.page > 0 || data.total > (filter.page + 1) * data.size) && (
						<div className="flex items-center justify-end gap-3">
							<button
								type="button"
								className={button}
								disabled={filter.page === 0}
								onClick={() => setFilter({ ...filter, page: filter.page - 1 })}
							>
								Previous
							</button>
							<span>Page {filter.page + 1}</span>
							<button
								type="button"
								className={button}
								disabled={data.total <= (filter.page + 1) * data.size}
								onClick={() => setFilter({ ...filter, page: filter.page + 1 })}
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
