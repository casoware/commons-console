import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Correspondence } from "#/features/correspondence/panel";
import { shortAddress } from "#/features/properties/address";
import { recordedAddress } from "../properties/address";
import {
	Body,
	button,
	field,
	heading,
	panel,
	primary,
} from "../site/published";
import { Destination } from "./destination";
import { FeeText } from "./fee-editor";
import { listRequests, readRequest, updateRequest } from "./forms.functions";
import { Packet } from "./packet";
import { ProcessingPanel } from "./processing-panel";
import type { ReviewChange } from "./review-input";

type Row = Awaited<ReturnType<typeof listRequests>>[number];
type Action = (data: ReviewChange) => Promise<void>;
export function Requests({
	scope,
	userId,
	initial,
}: {
	scope: string;
	userId: string;
	initial?: string;
}) {
	const [selected, setSelected] = useState(initial ?? "");
	const [busy, setBusy] = useState(false);
	const client = useQueryClient();
	const query = useQuery({
		queryKey: ["requests", scope],
		queryFn: () => listRequests(),
		gcTime: 0,
		retry: false,
	});
	const rows = query.data ?? [];
	async function apply(data: ReviewChange) {
		setBusy(true);
		try {
			await updateRequest({ data });
			toast.success("Submission updated");
		} catch (error) {
			toast.error(
				(error instanceof Error && error.message) ||
					"Could not update. Check the status and access.",
			);
		} finally {
			await client.invalidateQueries({ queryKey: ["requests"] });
			setBusy(false);
		}
	}
	if (query.isError) return <p role="alert">Submissions unavailable.</p>;
	if (!rows.length) return null;
	return (
		<section className={panel}>
			<h2 className={heading}>Submissions</h2>
			<ul className="divide-y">
				{rows.map((row) => (
					<li
						className="min-w-0 space-y-3 py-3 [overflow-wrap:anywhere]"
						key={row.id}
					>
						<button
							type="button"
							className="grid w-full gap-2 rounded-lg p-1 text-left hover:bg-muted sm:grid-cols-[1fr_auto]"
							aria-expanded={selected === row.id}
							onClick={() => setSelected(selected === row.id ? "" : row.id)}
						>
							<span>
								<strong>{row.title}</strong> ·{" "}
								{row.createdAt.toLocaleDateString("en-US")}
								<span className="block text-xs text-muted-foreground">
									{[row.home && shortAddress(row.home), row.sender]
										.filter(Boolean)
										.join(" · ")}
								</span>
							</span>
							<span className="capitalize">
								{row.status}
								{row.dueOn && ` · Due ${row.dueOn}`}
								{row.canAssign && !row.hasReviewer && " · Unassigned"}
								{row.handler && (
									<span className="block text-xs normal-case text-muted-foreground">
										Handled by{" "}
										{row.handler.id === userId ? "you" : row.handler.name}
									</span>
								)}
							</span>
						</button>
						{selected === row.id && (
							<fieldset disabled={busy} className="min-w-0 space-y-3">
								<button
									className={button}
									type="button"
									onClick={() =>
										navigator.clipboard.writeText(row.id).then(
											() => toast.success("Copied"),
											() => toast.error("Copy failed"),
										)
									}
								>
									Copy reference
								</button>
								{row.delivery && <p>Receipt delivery · {row.delivery}</p>}
								{row.canAssign &&
									row.status !== "approved" &&
									row.status !== "denied" && (
										<form
											key={row.version}
											className="flex flex-wrap items-end gap-2"
											onSubmit={(event) => {
												event.preventDefault();
												const form = new FormData(event.currentTarget);
												apply({
													action: "assign",
													id: row.id,
													version: row.version,
													route: String(form.get("route") ?? ""),
													dueOn: String(form.get("dueOn") ?? ""),
												});
											}}
										>
											<Destination assign selected={row.route ?? ""} />
											<label>
												Due date
												<input
													type="date"
													name="dueOn"
													className={field}
													defaultValue={row.dueOn ?? ""}
												/>
											</label>
											<button type="submit" className={button}>
												Assign
											</button>
										</form>
									)}
								{row.canTake && (
									<div className="flex flex-wrap gap-2">
										{row.handler?.id !== userId && (
											<button
												type="button"
												className={button}
												onClick={() =>
													apply({
														action: "take",
														id: row.id,
														version: row.version,
														handler: row.handler?.id ?? "",
													})
												}
											>
												{row.handler
													? `Take over from ${row.handler.name}`
													: "I will handle this"}
											</button>
										)}
										{row.handler?.id === userId && (
											<button
												type="button"
												className={button}
												onClick={() =>
													apply({
														action: "release",
														id: row.id,
														version: row.version,
														handler: userId,
													})
												}
											>
												Hand it back
											</button>
										)}
									</div>
								)}
								{row.canRead && (
									<Submission row={row} scope={scope} apply={apply} />
								)}
							</fieldset>
						)}
					</li>
				))}
			</ul>
		</section>
	);
}
function Submission({
	row,
	scope,
	apply,
}: {
	row: Row;
	scope: string;
	apply: Action;
}) {
	const query = useQuery({
		queryKey: ["requests", scope, row.id, row.version],
		queryFn: () => readRequest({ data: row.id }),
		gcTime: 0,
		retry: false,
	});
	if (query.isError) return <p role="alert">Response unavailable.</p>;
	const data = query.data;
	if (!data) return <p role="status">Loading response…</p>;
	const url = `/api/submissions?id=${data.id}`;
	const closed = ["approved", "denied"].includes(data.status);
	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		apply({
			action: String(form.get("action")) as
				| "request"
				| "reply"
				| "approve"
				| "deny",
			id: data.id,
			version: data.version,
			message: String(form.get("message") ?? ""),
		});
	};
	return (
		<div className="space-y-3 rounded-xl border p-3">
			<p>
				Form version {data.revision} · {data.createdAt.toLocaleString("en-US")}
			</p>
			<Body text={data.body} />
			{data.reviewer && <Correspondence kind="submission" id={data.id} />}
			{data.packet && <Packet packet={data.packet} />}
			{data.fee && (
				<>
					<FeeText {...data} />
					<p>Fee · {data.settlement ?? "Awaiting invoice"}</p>
				</>
			)}
			{data.fields.map((f) => {
				const a = data.answers.find((a) => a.field === f.id);
				const file = data.attachments.find((item) => item.field === f.id);
				if (!a && f.type !== "instruction" && f.type !== "section") return null;
				return (
					<div key={f.id}>
						<strong>{f.label}</strong>
						{file ? (
							<a
								className="block underline"
								href={`${url}&attachment=${file.id}`}
								download
							>
								{file.name} · {file.byteCount} bytes
							</a>
						) : (
							a && (
								<p className="whitespace-pre-line">
									{(a.propertyId ? recordedAddress(a.value) : a.value) ||
										"No response"}
								</p>
							)
						)}
					</div>
				);
			})}
			{data.reviewer && (data.fee || data.template === "closing") && (
				<ProcessingPanel data={data} scope={scope} />
			)}
			<div className="flex flex-wrap gap-2">
				<a className={button} href={url} download>
					Download PDF
				</a>
				{data.canExport && (
					<a className={button} href={`${url}&format=json`} download>
						Export record
					</a>
				)}
				{data.reviewer && (
					<button
						type="button"
						className={button}
						onClick={() =>
							apply({ action: "resend", id: data.id, version: data.version })
						}
					>
						Resend receipt
					</button>
				)}
			</div>
			{data.history.map((item) => (
				<article key={item.id} className="border-t pt-2">
					<strong className="capitalize">{item.kind}</strong> ·{" "}
					{item.createdAt.toLocaleString("en-US")}
					<p className="whitespace-pre-line">{item.message}</p>
				</article>
			))}
			{!closed && (data.reply || data.reviewer) && (
				<form className="grid gap-2" onSubmit={submit}>
					<label>
						Action
						<select className={field} name="action">
							{data.reply && (
								<option value="reply">Reply with information</option>
							)}
							{data.reviewer && (
								<option value="request">Request information</option>
							)}
							{data.decide && (
								<>
									<option value="approve" disabled={!data.mayApprove}>
										{data.mayApprove ? "Approve" : "Approval requires payment"}
									</option>
									<option value="deny">Deny</option>
								</>
							)}
						</select>
					</label>
					<label>
						Message to the other party
						<textarea
							className={field}
							required
							rows={3}
							maxLength={4000}
							name="message"
						/>
					</label>
					<button type="submit" className={primary}>
						Send update
					</button>
				</form>
			)}
		</div>
	);
}
