import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { SharedCheck } from "../access/shared";
import { contactLabels } from "./contact";
import { button, field, type Party, primary, type Register } from "./editor";
import { updateHousehold } from "./register.functions";
import { ownRequest } from "./requests";

export const panel = "surface space-y-3 text-sm";
export const heading = "text-lg font-semibold tracking-tight";
export function ActionForm({
	values,
	children,
	className = "flex flex-wrap items-end gap-2",
}: {
	values: Record<string, string | number>;
	children: ReactNode;
	className?: string;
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
export function Preferences({
	profile,
	data,
	staff = false,
}: {
	profile: Profile;
	data: Data;
	staff?: boolean;
}) {
	const { revision, id: personId } = profile;
	const changes = data.preferences.filter((p) => p.personId === personId);
	const previous = changes[0]?.id ?? 0;
	const current = changes.find((p) => p.revision === revision);
	const due =
		!current?.confirmedOn ||
		current.confirmedOn.slice(0, 4) !== data.today.slice(0, 4);
	const requests = data.requests.filter((p) => p.personId === personId);
	const pending = requests.find((r) => r.accepted === null);
	return (
		<section className={panel}>
			<h2 className={heading}>Contact confirmation</h2>
			<p>
				{current?.confirmedOn
					? `Last confirmed ${current.confirmedOn}`
					: "No confirmation for these details"}
				{due && " · Annual review due"}
			</p>
			{!staff && !pending && (
				<details>
					<summary className="cursor-pointer font-medium">
						Request a correction
					</summary>
					<ActionForm
						values={{ action: "request", personId, revision }}
						className="mt-3 grid gap-3"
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
						<button className={button} type="submit">
							Send for review
						</button>
					</ActionForm>
				</details>
			)}
			{pending ? (
				<div className="space-y-2 rounded-lg border p-3">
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
			<ActionForm
				key={`${personId}-${revision}-${previous}`}
				values={{ action: "choices", personId, revision, previous }}
				className="space-y-3"
			>
				<label className="flex gap-2">
					<input type="checkbox" name="confirm" />
					{staff
						? "Record confirmation of current details"
						: "I confirm my contact details are current"}
				</label>
				<h3 className="border-t pt-3 font-semibold">Delivery and notices</h3>
				<label className="flex gap-2">
					<input
						type="checkbox"
						name="postal"
						defaultChecked={current?.postal}
					/>
					Prefer postal delivery
				</label>
				<label className="flex gap-2">
					<input
						type="checkbox"
						name="emailNotice"
						defaultChecked={current?.emailNotice}
						disabled={!profile.email}
					/>
					Consent to electronic notices by email
				</label>
				<label className="flex gap-2">
					<input
						type="checkbox"
						name="optionalNews"
						defaultChecked={current?.optionalNews}
						disabled={!profile.email}
					/>
					Receive optional news by email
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
				<h3 className="border-t pt-3 font-semibold">
					Private resident directory
				</h3>
				<p className="text-muted-foreground">
					Include a name to appear. Only selected fields are visible to approved
					residents.
				</p>
				<div className="flex flex-wrap gap-4">
					<label>
						<input
							type="checkbox"
							name="shareName"
							defaultChecked={current?.shareName}
						/>{" "}
						Name
					</label>
					<label>
						<input
							type="checkbox"
							name="shareEmail"
							defaultChecked={current?.shareEmail}
							disabled={!profile.email}
						/>{" "}
						Email
					</label>
					<label>
						<input
							type="checkbox"
							name="sharePhone"
							defaultChecked={current?.sharePhone}
							disabled={!profile.phone}
						/>{" "}
						Phone
					</label>
					<label>
						<input
							type="checkbox"
							name="shareAddress"
							defaultChecked={current?.shareAddress}
							disabled={!profile.mailingAddress}
						/>{" "}
						Mailing address
					</label>
				</div>
				<p className="text-muted-foreground">
					{staff ? "Record only the choices confirmed by this contact. " : ""}
					Clear a choice and save to withdraw it.
				</p>
				<button type="submit" className={primary}>
					Save preferences
				</button>
			</ActionForm>
			{changes.length > 0 && (
				<details>
					<summary className="cursor-pointer font-medium">
						Consent history
					</summary>
					<ul className="mt-2 divide-y">
						{changes.map((row) => (
							<li key={row.id} className="py-2">
								{new Date(row.createdAt).toLocaleString("en-US")} · Contact
								revision {row.revision} ·{" "}
								{row.emailNotice ? "Email notices allowed" : "No email consent"}
								{row.optionalNews && " · Optional news"}
								{row.postal && " · Postal preferred"}
								{row.contactBy &&
									` · Contact by ${contactLabels[row.contactBy].toLowerCase()}`}{" "}
								·{" "}
								{row.shareName
									? `${[
											"Name",
											row.shareEmail && "email",
											row.sharePhone && "phone",
											row.shareAddress && "mailing address",
										]
											.filter(Boolean)
											.join(", ")} shared`
									: "Private"}
							</li>
						))}
					</ul>
				</details>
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
	const rows = data.problems.filter((p) => p.personId === profile.id);
	const postal = profile.mailingAddress || profile.homeAddress;
	return (
		<section className={panel}>
			<h2 className={heading}>Delivery issues</h2>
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
			<ActionForm
				values={{
					action: "report",
					personId: profile.id,
					revision: profile.revision,
				}}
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
				<button
					type="submit"
					disabled={!profile.email && !postal}
					className={button}
				>
					Report issue
				</button>
			</ActionForm>
		</section>
	);
}
