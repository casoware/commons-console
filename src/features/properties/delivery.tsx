import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { Dialog } from "../documents/dialog";
import { HeldNotice } from "../outbound/limited";
import { homeNames } from "./address";
import { communicationText, countingChoice } from "./communication";
import { contactLabels } from "./contact";
import {
	activeOn,
	button,
	field,
	type Lot,
	link,
	primary,
	type Register,
	relationshipLabel,
} from "./editor";
import { standing } from "./people";
import { ActionForm, heading, panel } from "./preferences";
import { ownRequest } from "./requests";

const active = (data: Register, propertyId: string) =>
	data.relationships.filter(
		(r) => r.propertyId === propertyId && r.personId && activeOn(r, data.today),
	);
/** A button whose question opens in a dialog. */
function Asks({
	label,
	title,
	submit,
	values,
	children,
}: {
	label: string;
	title: string;
	submit: string;
	values: Record<string, string | number>;
	children: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const close = () => setOpen(false);
	return (
		<>
			<button type="button" className={button} onClick={() => setOpen(true)}>
				{label}
			</button>
			{open && (
				<Dialog title={title} close={close}>
					<ActionForm values={values} className="space-y-4" done={close}>
						{children}
						<button type="submit" className={primary}>
							{submit}
						</button>
					</ActionForm>
				</Dialog>
			)}
		</>
	);
}
export function Household({ data, lot }: { data: Register; lot: Lot }) {
	const rows = active(data, lot.id);
	if (lot.status !== "active" || !rows.length) return null;
	return (
		<section className={panel}>
			<h2 className={heading}>Current delivery and access</h2>
			<ul className="divide-y">
				{rows.map((row) => {
					const party = data.parties.find((p) => p.id === row.personId);
					const assignment = data.assignments.find(
						(a) => a.relationshipId === row.id,
					);
					const role = assignment?.primary
						? "primary"
						: assignment
							? "extra"
							: "remove";
					const history = data.invitations.filter(
						(i) => i.relationshipId === row.id,
					);
					const invitation = history.find(
						(i) => i.status !== "revoked" && i.status !== "expired",
					);
					const subject = { propertyId: lot.id, relationshipId: row.id };
					return (
						<li key={row.id} className="space-y-3 py-3">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<div>
									<strong>{relationshipLabel(row, data)}</strong>
									<p>{party?.email}</p>
								</div>
								{lot.canEdit ? (
									<ActionForm
										key={role}
										values={{ action: "delivery", ...subject }}
									>
										<label>
											Billing contact
											<select className={field} name="role" defaultValue={role}>
												<option value="remove">None</option>
												<option value="primary">Primary recipient</option>
												<option value="extra">Extra contact</option>
											</select>
										</label>
										<button className={button} type="submit">
											Save recipient
										</button>
									</ActionForm>
								) : (
									<span>
										{assignment
											? assignment.primary
												? "Primary recipient"
												: "Extra contact"
											: "No billing role"}
									</span>
								)}
							</div>
							{invitation ? (
								<div className="flex flex-wrap items-center gap-3">
									<strong className="capitalize">
										{invitation.status === "claimed"
											? "Waiting for approval"
											: invitation.status}
									</strong>
									{invitation.status !== "approved" && (
										<span>Expires {invitation.expiresOn}</span>
									)}
									{invitation.email && invitation.email !== party?.email && (
										<span>Account · {invitation.email}</span>
									)}
									{lot.canApprove &&
									invitation.status === "claimed" &&
									!invitation.own ? (
										<Link to="/app/approvals" className={button}>
											Approve or refuse
										</Link>
									) : (
										lot.canApprove && (
											<>
												{invitation.status === "claimed" && (
													<p className="basis-full">{ownRequest}</p>
												)}
												<Asks
													label="Revoke"
													title={`Revoke access of ${party?.name}`}
													submit="Revoke"
													values={{
														action: "decide",
														decision: "revoke",
														propertyId: lot.id,
														invitationId: invitation.id,
													}}
												>
													<p>
														{invitation.status === "approved"
															? "Access to this home ends now."
															: "The invitation no longer works."}
													</p>
												</Asks>
											</>
										)
									)}
								</div>
							) : (
								party?.kind === "individual" && (
									<div>
										<p className="text-muted-foreground">
											No approved login
											{history.length
												? ` · Last invitation ${history[0].status}`
												: ""}
										</p>
										{lot.canInvite && party.email && (
											<div className="mt-2">
												<Asks
													label="Invite"
													title={`Invite ${party.name}`}
													submit="Send invitation"
													values={{ action: "invite", ...subject }}
												>
													<p>Goes to {party.email}.</p>
													<HeldNotice addresses={[party.email]} />
													<label className="block">
														Expires at the start of
														<input
															type="date"
															name="expiresOn"
															required
															min={data.today}
															className={field}
														/>
													</label>
												</Asks>
											</div>
										)}
									</div>
								)
							)}
						</li>
					);
				})}
			</ul>
		</section>
	);
}

export function DeliveryList({
	data,
	openLot,
	openPerson,
}: {
	data: Register;
	openLot: (id: string) => void;
	openPerson: (id: string) => void;
}) {
	const [filter, setFilter] = useState("all");
	const names = homeNames(
		data.lots.map((lot) => ({
			id: lot.id,
			street: lot.streetAddress,
			lot: lot.lotId,
		})),
		{ lots: true },
	);
	// Mail goes to current people only, so nobody else has a delivery to fix.
	const pending = data.parties.filter(
		(p) =>
			standing(data, p.id, data.today).now &&
			(data.problems.some((i) => !i.resolvedAt && i.personId === p.id) ||
				data.requests.some((i) => i.personId === p.id)),
	);
	return (
		<div className="space-y-3">
			{pending.length > 0 && (
				<section className={panel}>
					<h2 className={heading}>Needs review</h2>
					<ul className="divide-y">
						{pending.map((p) => (
							<li
								key={p.id}
								className="flex flex-wrap justify-between gap-2 py-2"
							>
								<button
									className={link}
									type="button"
									onClick={() => openPerson(p.id)}
								>
									{p.name}
								</button>
								<span>
									{[
										...data.problems
											.filter((i) => !i.resolvedAt && i.personId === p.id)
											.map((i) =>
												i.channel === "email"
													? "Bounced email"
													: "Returned mail",
											),
										data.requests.some((i) => i.personId === p.id) &&
											"Contact correction",
									]
										.filter(Boolean)
										.join(" · ")}
								</span>
							</li>
						))}
					</ul>
				</section>
			)}
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className={heading}>Current billing contacts</h2>
				<select
					className={`${field} sm:max-w-64`}
					aria-label="Filter delivery list"
					value={filter}
					onChange={(e) => setFilter(e.target.value)}
				>
					<option value="all">All active properties</option>
					<option value="missing">Missing primary recipient</option>
					<option value="offline">No approved login</option>
				</select>
			</div>
			<div className={panel}>
				{data.lots
					.filter((lot) => lot.status === "active")
					.map((lot) => {
						const items = active(data, lot.id);
						const rows = items
							.flatMap((r) => {
								const assignment = data.assignments.find(
									(a) => a.relationshipId === r.id,
								);
								const profile = data.parties.find((p) => p.id === r.personId);
								if (!assignment || !profile) return [];
								const choice = countingChoice(data.preferences, profile);
								const problems = data.problems.filter(
									(p) => p.personId === profile.id && !p.resolvedAt,
								);
								// Mail about this home goes to this home, unless the owner is
								// known to live elsewhere.
								const fallback =
									profile.homeAddress &&
									(r.residence === "absentee"
										? profile.homeAddress
										: lot.mailingAddress || lot.streetAddress);
								return [{ assignment, profile, choice, problems, fallback }];
							})
							.sort(
								(a, b) =>
									Number(b.assignment.primary) - Number(a.assignment.primary),
							);
						const online = data.invitations.some(
							(i) => i.status === "approved" && i.propertyId === lot.id,
						);
						const missing = !rows.some((r) => r.assignment.primary);
						if (
							(filter === "missing" && !missing) ||
							(filter === "offline" && online)
						)
							return null;
						return (
							<article
								key={lot.id}
								className="space-y-2 border-b py-3 last:border-0"
							>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<button
										className={link}
										type="button"
										onClick={() => openLot(lot.id)}
									>
										{names.get(lot.id)}
									</button>
									{!online && <span>No approved login</span>}
								</div>
								{missing && <strong>Missing primary recipient</strong>}
								{rows.map(
									({ profile, assignment, choice, problems, fallback }) => (
										<div
											key={assignment.relationshipId}
											className="grid gap-2 sm:grid-cols-3"
										>
											<div>
												<button
													type="button"
													className={link}
													onClick={() => openPerson(profile.id)}
												>
													{profile.name}
												</button>
												<p>{assignment.primary ? "Primary" : "Extra"}</p>
											</div>
											<div className="whitespace-pre-line">
												{profile.mailingAddress ||
													fallback ||
													"Missing postal address"}
												{fallback && (
													<p className="text-muted-foreground">Home address</p>
												)}
												<p>{profile.email}</p>
											</div>
											<div>
												<p>{communicationText(choice)}</p>
												{choice?.contactBy && (
													<p>
														Contact by{" "}
														{contactLabels[choice.contactBy].toLowerCase()}
													</p>
												)}
												{problems.length > 0 && (
													<strong>Review failed delivery</strong>
												)}
											</div>
										</div>
									),
								)}
							</article>
						);
					})}
			</div>
		</div>
	);
}
