import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { DialogButton, DialogForm, refuse } from "#/components/dialog";
import { type Column, Listing } from "#/components/listing";
import { Correspondence } from "#/features/correspondence/panel";
import { shortAddress } from "#/features/properties/address";
import { fileOf, nameOf } from "#/features/references/names";
import { recordedAddress } from "../properties/address";
import { Body, button, field, primary } from "../site/published";
import { ClosingFacts, closingState } from "./closings";
import { Destination } from "./destination";
import { FeeText } from "./fee-editor";
import { listRequests, readRequest, updateRequest } from "./forms.functions";
import { Packet } from "./packet";
import { ProcessingPanel } from "./processing-panel";
import type { ReviewChange } from "./review-input";

type Row = Awaited<ReturnType<typeof listRequests>>[number];
type Action = (data: ReviewChange) => Promise<boolean>;
export const submissionStates = {
	submitted: "Submitted",
	requested: "Waiting for the sender",
	answered: "Answered",
	approved: "Approved",
	denied: "Denied",
};
export type SubmissionState = keyof typeof submissionStates;
const states = Object.keys(submissionStates) as SubmissionState[];
/** What this account may see, as the server lists it. */
export const useRequests = (scope: string) =>
	useQuery({
		queryKey: ["requests", scope],
		queryFn: () => listRequests(),
		gcTime: 0,
		retry: false,
	});
const rowId = (row: Row) => row.id;
const homeOf = (row: Row) =>
	row.closing?.home ?? (row.home ? shortAddress(row.home) : "");
const senderOf = (row: Row) =>
	row.closing?.details?.contact ?? row.sender ?? "";
const columns: Column<Row>[] = [
	{
		title: "Received",
		value: (r) => r.createdAt.getTime(),
		show: (r) => r.createdAt.toLocaleDateString("en-US"),
	},
	{
		title: "Form",
		value: (r) =>
			r.closing?.recorded ? `${r.title}, entered by the board` : r.title,
		opens: true,
	},
	{ title: "Home", value: homeOf, wide: true },
	{ title: "From", value: senderOf, wide: true },
	{
		title: "State",
		value: (r) => states.indexOf(r.status),
		show: (r) => (
			<>
				{submissionStates[r.status]}
				{r.closing && closingState(r.closing) && (
					<span className="block text-xs text-muted-foreground">
						{closingState(r.closing)}
					</span>
				)}
			</>
		),
	},
	{ title: "Due", value: (r) => r.dueOn ?? "", wide: true },
	{
		title: "Handled by",
		value: (r) =>
			r.handler?.name ?? (r.canAssign && !r.hasReviewer ? "Unassigned" : ""),
		wide: true,
	},
];
export function Requests({
	scope,
	userId,
	state,
	mine,
}: {
	scope: string;
	userId: string;
	// Only those in this state, or only those this person handles.
	state?: SubmissionState;
	mine?: boolean;
}) {
	const [busy, setBusy] = useState(false);
	const client = useQueryClient();
	const query = useRequests(scope);
	const all = query.data ?? [];
	const rows = all.filter(
		(row) =>
			(!state || row.status === state) && (!mine || row.handler?.id === userId),
	);
	async function apply(data: ReviewChange) {
		setBusy(true);
		try {
			await updateRequest({ data });
			toast.success("Submission updated");
			return true;
		} catch (error) {
			refuse(
				(error instanceof Error && error.message) ||
					"Could not update. Check the status and access.",
			);
			return false;
		} finally {
			await client.invalidateQueries({ queryKey: ["requests"] });
			setBusy(false);
		}
	}
	if (query.isError) return <p role="alert">Submissions unavailable.</p>;
	if (query.isPending) return <p role="status">Loading submissions…</p>;
	return (
		<Listing
			key={`${state} ${mine}`}
			label="Submissions"
			rows={rows}
			all={all}
			columns={columns}
			id={rowId}
			empty="No submissions here."
			detail={(row) => (
				<div
					className="min-w-0 space-y-3 text-sm [overflow-wrap:anywhere]"
					key={row.id}
				>
					<div>
						<h4 className="font-semibold">
							{row.title} · {row.createdAt.toLocaleDateString("en-US")}
						</h4>
						<p className="text-muted-foreground">
							{[
								homeOf(row),
								senderOf(row),
								submissionStates[row.status],
								row.dueOn && `Due ${row.dueOn}`,
								row.canAssign && !row.hasReviewer && "Unassigned",
								row.handler &&
									`Handled by ${row.handler.id === userId ? "you" : row.handler.name}`,
							]
								.filter(Boolean)
								.join(" · ")}
						</p>
					</div>
					{row.closing && (
						<ClosingFacts
							key={`${row.id} ${row.closing.revision}`}
							closing={row.closing}
						/>
					)}
					<fieldset disabled={busy} className="min-w-0 space-y-3">
						{row.delivery && <p>Receipt delivery · {row.delivery}</p>}
						{row.canAssign &&
							row.status !== "approved" &&
							row.status !== "denied" && (
								<DialogButton label="Assign">
									<DialogForm
										label="Assign"
										save={(form) =>
											apply({
												action: "assign",
												id: row.id,
												version: row.version,
												route: String(form.get("route") ?? ""),
												dueOn: String(form.get("dueOn") ?? ""),
											})
										}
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
									</DialogForm>
								</DialogButton>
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
				</div>
			)}
		/>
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
		<div className="space-y-3">
			<p>
				{data.recorded ? "Recorded" : `Form version ${data.revision}`} ·{" "}
				{data.createdAt.toLocaleString("en-US")}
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
								href={fileOf("submissions", data.id, {
									attachment: nameOf(file.id) ?? "",
								})}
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
				<a className={button} href={fileOf("submissions", data.id)} download>
					Download PDF
				</a>
				{data.canExport && (
					<a
						className={button}
						href={fileOf("submissions", data.id, { format: "json" })}
						download
					>
						Export record
					</a>
				)}
				{data.reviewer && data.reachable && (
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
			{!closed &&
				(data.reply || data.decide || (data.reviewer && data.reachable)) && (
					<form className="grid gap-2" onSubmit={submit}>
						<label>
							Action
							<select className={field} name="action">
								{data.reply && (
									<option value="reply">Reply with information</option>
								)}
								{data.reviewer && data.reachable && (
									<option value="request">Request information</option>
								)}
								{data.decide && (
									<>
										<option value="approve" disabled={!data.mayApprove}>
											{data.mayApprove
												? "Approve"
												: "Approval requires payment"}
										</option>
										<option value="deny">Deny</option>
									</>
								)}
							</select>
						</label>
						<label>
							{data.reachable ? "Message to the other party" : "Note"}
							<textarea
								className={field}
								required
								rows={3}
								maxLength={4000}
								name="message"
							/>
						</label>
						<button type="submit" className={primary}>
							{data.reachable ? "Send update" : "Save"}
						</button>
					</form>
				)}
		</div>
	);
}
