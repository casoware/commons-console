import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Actions, Dialog } from "#/components/dialog";
import { SharedCheck } from "../access/shared";
import { communicationText, countingChoice } from "./communication";
import { Answers } from "./communication-view";
import { contactLabels } from "./contact";
import {
	button,
	field,
	link,
	type Party,
	primary,
	type Register,
} from "./editor";
import { updateHousehold } from "./register.functions";
import { ownRequest } from "./requests";

export const panel = "surface space-y-3 text-sm";
export const heading = "text-lg font-semibold tracking-tight";
export function ActionForm({
	values,
	children,
	className = "flex flex-wrap items-end gap-2",
	done,
}: {
	values: Record<string, string | number>;
	children: ReactNode;
	className?: string;
	// Once it is saved, for example to close a dialog.
	done?: () => void;
}) {
	const client = useQueryClient();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [shared, setShared] = useState(false);
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const data = { ...values };
		for (const [name, value] of new FormData(event.currentTarget))
			data[name] = String(value).trim();
		setBusy(true);
		setError("");
		try {
			const result = await updateHousehold({ data });
			if (!result.ok) {
				setError(result.message);
				setShared(!!result.shared);
				return;
			}
			setShared(false);
			toast(result.message);
			await Promise.all(
				["property-register", "resident"].map((key) =>
					client.invalidateQueries({ queryKey: [key] }),
				),
			);
			done?.();
		} catch {
			setError("Change unconfirmed. Refresh before trying again.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<form onSubmit={submit}>
			<fieldset
				className={`min-w-0 disabled:opacity-50 ${className}`}
				disabled={busy}
			>
				{children}
				{shared && <SharedCheck />}
			</fieldset>
			{error && (
				<p role="alert" className="mt-2 text-sm text-destructive">
					{error}
				</p>
			)}
		</form>
	);
}

type Profile = Pick<
	Party,
	"id" | "revision" | "name" | "email" | "phone" | "mailingAddress"
>;
type Data = Pick<Register, "preferences" | "requests" | "today">;
type Choice = Data["preferences"][number];
const directoryText = (row?: Choice) =>
	row?.shareName
		? `${[
				"Name",
				row.shareEmail && "email",
				row.sharePhone && "phone",
				row.shareAddress && "mailing address",
			]
				.filter(Boolean)
				.join(", ")} shared`
		: "Not listed";

/** What a person chose and confirmed. Each change opens in a dialog. */
export function Preferences({
	profile,
	data,
	staff = false,
	former = false,
}: {
	profile: Profile;
	data: Data;
	staff?: boolean;
	former?: boolean;
}) {
	const { revision, id: personId } = profile;
	const [open, setOpen] = useState<
		"contact" | "correction" | "communication"
	>();
	const close = () => setOpen(undefined);
	const changes = data.preferences.filter((p) => p.personId === personId);
	const previous = changes[0]?.id ?? 0;
	const current = changes.find((p) => p.revision === revision);
	const communication = countingChoice(changes, profile);
	const due =
		!current?.confirmedOn ||
		current.confirmedOn.slice(0, 4) !== data.today.slice(0, 4);
	const requests = data.requests.filter((p) => p.personId === personId);
	const pending = requests.find((r) => r.accepted === null);
	const opens = (panel: NonNullable<typeof open>, text: string) => (
		<button type="button" className={button} onClick={() => setOpen(panel)}>
			{text}
		</button>
	);
	const check = (
		name: "shareName" | "shareEmail" | "sharePhone" | "shareAddress",
		text: string,
		recorded: unknown = true,
	) => (
		<label>
			<input
				type="checkbox"
				name={name}
				defaultChecked={current?.[name]}
				disabled={!recorded}
			/>{" "}
			{text}
		</label>
	);
	const history = (
		<ul className="mt-2 divide-y">
			{changes.map((row) => (
				<li key={row.id} className="py-2">
					{new Date(row.createdAt).toLocaleString("en-US")} · Contact revision{" "}
					{row.revision} · {communicationText(row)}
					{row.contactBy &&
						` · Contact by ${contactLabels[row.contactBy].toLowerCase()}`}{" "}
					· {directoryText(row)}
				</li>
			))}
		</ul>
	);
	// Nothing more is sent to them, so there is nothing to choose.
	if (former)
		return changes.length ? (
			<section className={panel}>
				<h2 className={heading}>Earlier preferences</h2>
				{history}
			</section>
		) : null;
	const facts: [string, ReactNode][] = [
		[
			"Communication from the association",
			<>
				{communicationText(communication)}
				{!staff && (
					<>
						{" · "}
						<Link
							to="/app/security"
							search={{ view: "notices" }}
							className={link}
						>
							Change
						</Link>
					</>
				)}
			</>,
		],
		[
			"Contact details confirmed",
			`${current?.confirmedOn ?? "Not yet"}${due ? " · Annual review due" : ""}`,
		],
		[
			staff ? "Best way to reach them" : "Best way to reach me",
			current?.contactBy ? contactLabels[current.contactBy] : "No preference",
		],
		["Resident directory", directoryText(current)],
	];
	return (
		<section className={panel}>
			<h2 className={heading}>Contact and communication</h2>
			<dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
				{facts.map(([title, text]) => (
					<div key={title}>
						<dt className="text-muted-foreground">{title}</dt>
						<dd>{text}</dd>
					</div>
				))}
			</dl>
			<div className="flex flex-wrap gap-2">
				{staff && opens("communication", "Record communication choice")}
				{opens("contact", staff ? "Record preferences" : "Confirm or change")}
				{!staff && !pending && opens("correction", "Request a correction")}
			</div>
			{pending ? (
				<div className="space-y-2 border-l-4 border-primary pl-3">
					<strong>Correction pending review</strong>
					<p>
						{pending.email || "No email"} · {pending.phone || "No phone"}
					</p>
					<p className="whitespace-pre-line">
						{pending.mailingAddress || "No mailing address"}
					</p>
					{staff && pending.own && <p>{ownRequest}</p>}
					{staff && !pending.own && (
						<div className="flex flex-wrap gap-2">
							{(["accept", "reject"] as const).map((decision) => (
								<ActionForm
									key={decision}
									values={{
										action: "review",
										personId,
										decision,
										correctionId: pending.id,
									}}
								>
									<button
										type="submit"
										className={button}
										disabled={
											decision === "accept" && pending.revision !== revision
										}
									>
										{decision === "accept" ? "Accept correction" : "Reject"}
									</button>
								</ActionForm>
							))}
						</div>
					)}
				</div>
			) : (
				requests.length > 0 && (
					<p>
						Latest correction {requests[0].accepted ? "accepted" : "declined"}
					</p>
				)
			)}
			{changes.length > 0 && (
				<details>
					<summary className="cursor-pointer font-medium">History</summary>
					{history}
				</details>
			)}
			{open === "communication" && (
				<Dialog title="Communication from the association" close={close}>
					<ActionForm
						values={{
							action: "communication",
							personId,
							revision,
							previous,
						}}
						className="space-y-4"
						done={close}
					>
						<p>Record only what {profile.name} told you in writing.</p>
						<Answers
							email={!!profile.email}
							value={
								communication?.electronic == null
									? undefined
									: communication.electronic
										? "yes"
										: "no"
							}
						/>
						{!profile.email && <p>There is no email address on file.</p>}
						<Actions>
							<button type="submit" className={primary}>
								Save
							</button>
						</Actions>
					</ActionForm>
				</Dialog>
			)}
			{open === "contact" && (
				<Dialog
					title={staff ? `Preferences of ${profile.name}` : "My preferences"}
					close={close}
				>
					<ActionForm
						values={{ action: "choices", personId, revision, previous }}
						className="space-y-4"
						done={close}
					>
						<label className="flex gap-2">
							<input type="checkbox" name="confirm" />
							{staff
								? "Record confirmation of current details"
								: "I confirm my contact details are current"}
						</label>
						<label className="block">
							Best way to reach {staff ? "this contact" : "me"}
							<select
								name="contactBy"
								defaultValue={current?.contactBy ?? ""}
								className={field}
							>
								<option value="">No preference</option>
								{Object.entries(contactLabels).map(([value, text]) => (
									<option key={value} value={value}>
										{text}
									</option>
								))}
							</select>
						</label>
						<fieldset className="space-y-2">
							<legend className="font-semibold">Resident directory</legend>
							<p className="text-muted-foreground">
								Include a name to appear. Only approved residents see what is
								selected.
								{staff && " Record only what this contact confirmed."}
							</p>
							<div className="flex flex-wrap gap-4">
								{check("shareName", "Name")}
								{check("shareEmail", "Email", profile.email)}
								{check("sharePhone", "Phone", profile.phone)}
								{check(
									"shareAddress",
									"Mailing address",
									profile.mailingAddress,
								)}
							</div>
						</fieldset>
						<Actions>
							<button type="submit" className={primary}>
								Save preferences
							</button>
						</Actions>
					</ActionForm>
				</Dialog>
			)}
			{open === "correction" && (
				<Dialog title="Request a correction" close={close}>
					<ActionForm
						values={{ action: "request", personId, revision }}
						className="grid gap-3"
						done={close}
					>
						<label>
							Email
							<input
								type="email"
								name="email"
								maxLength={254}
								defaultValue={profile.email ?? ""}
								className={field}
							/>
						</label>
						<label>
							Phone
							<input
								name="phone"
								maxLength={50}
								defaultValue={profile.phone ?? ""}
								className={field}
							/>
						</label>
						<label>
							Mailing address
							<textarea
								name="mailingAddress"
								maxLength={500}
								defaultValue={profile.mailingAddress ?? ""}
								className={field}
							/>
						</label>
						<p className="text-muted-foreground">
							Your preferences stay, except those for a detail you remove.
							Sign-in and ownership stay the same.
						</p>
						<Actions>
							<button className={primary} type="submit">
								Send for review
							</button>
						</Actions>
					</ActionForm>
				</Dialog>
			)}
		</section>
	);
}

export function Problems({
	data,
	profile,
}: {
	data: Register;
	profile: Party;
}) {
	const [reporting, setReporting] = useState(false);
	const rows = data.problems.filter((p) => p.personId === profile.id);
	const postal = profile.mailingAddress || profile.homeAddress;
	return (
		<section className={panel}>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className={heading}>Delivery issues</h2>
				<button
					type="button"
					disabled={!profile.email && !postal}
					className={button}
					onClick={() => setReporting(true)}
				>
					Report issue
				</button>
			</div>
			{!rows.length && <p className="text-muted-foreground">None reported.</p>}
			{rows.map((row) => (
				<div
					key={row.id}
					className="flex flex-wrap items-center justify-between gap-2"
				>
					<span>
						{row.occurredOn} ·{" "}
						{row.channel === "email" ? "Bounced email" : "Returned mail"} ·{" "}
						{row.address}
					</span>
					{row.resolvedAt ? (
						"Resolved"
					) : (
						<ActionForm
							values={{
								action: "resolve",
								personId: profile.id,
								issueId: row.id,
							}}
						>
							<button className={button} type="submit">
								Mark resolved
							</button>
						</ActionForm>
					)}
				</div>
			))}
			{reporting && (
				<Dialog
					title="Report a delivery issue"
					close={() => setReporting(false)}
				>
					<ActionForm
						values={{
							action: "report",
							personId: profile.id,
							revision: profile.revision,
						}}
						className="grid gap-3"
						done={() => setReporting(false)}
					>
						<label>
							Issue
							<select name="channel" required className={field}>
								<option value="email" disabled={!profile.email}>
									Bounced email
								</option>
								<option value="postal" disabled={!postal}>
									Returned mail
								</option>
							</select>
						</label>
						<label>
							Date
							<input
								type="date"
								required
								max={data.today}
								defaultValue={data.today}
								name="occurredOn"
								className={field}
							/>
						</label>
						<Actions>
							<button type="submit" className={primary}>
								Report issue
							</button>
						</Actions>
					</ActionForm>
				</Dialog>
			)}
		</section>
	);
}
