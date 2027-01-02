import { type FormEvent, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { EvidenceField } from "../documents/evidence-field";
import { shortAddress } from "./address";
import { capacities } from "./capacity";
import type { RosterInput } from "./input";
import { type readRegister, saveRegister } from "./register.functions";

export type Register = Awaited<ReturnType<typeof readRegister>>;
export type Lot = Register["lots"][number];
export type Party = Register["parties"][number];
export type Relationship = Register["relationships"][number];
export type Action = RosterInput["action"];

export const button =
	"inline-flex items-center justify-center gap-1.5 rounded-lg border bg-card px-3 py-2 text-sm font-medium hover:bg-accent disabled:opacity-50";
export const primary =
	"inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50";
export const field =
	"block w-full min-w-0 rounded-lg border bg-background px-3 py-2 text-sm text-foreground";
export const link = "text-sm font-medium text-primary hover:underline";
const headings: Record<Action, string> = {
	addProperty: "New property",
	editProperty: "Edit property",
	correctLot: "Correct lot ID",
	addPerson: "New person or entity",
	editContact: "Edit contact details",
	addRelationship: "Record relationship or vacancy",
	endRelationship: "End relationship",
	expectEnd: "Expected end",
	addRecord: "Add correspondence or evidence",
};

export const relationshipRole = (row: Pick<Relationship, "role">) =>
	capacities[row.role];
export const activeOn = (row: Relationship, day: string) =>
	!!row.startsOn && row.startsOn <= day && (!row.endsOn || row.endsOn > day);
export function relationshipLabel(row: Relationship, data: Register) {
	const name = (id: string | null) =>
		data.parties.find((p) => p.id === id)?.name;
	const residence = row.residence === "unknown" ? "" : ` · ${row.residence}`;
	return (
		[
			capacities[row.role],
			name(row.personId),
			row.representsId ? `for ${name(row.representsId)}` : "",
		]
			.filter(Boolean)
			.join(" · ") + residence
	);
}

export function Editor({
	action,
	data,
	lot,
	party,
	relationship,
	asOf,
	close,
	done,
}: {
	action: Action;
	data: Register;
	lot?: Lot;
	party?: Party;
	relationship?: Relationship;
	asOf: string;
	close: () => void;
	done: (id: string) => Promise<void>;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [role, setRole] = useState("owner");
	const [kind, setKind] = useState("letter");
	const isProfile = action === "editContact" || action === "addPerson";
	const isProperty = action === "editProperty" || action === "addProperty";
	const history = data.relationships.filter(
		(row) => row.propertyId === lot?.id,
	);
	const represented = history.filter((row) => row.role === "owner");
	useLayoutEffect(() => {
		const node = dialog.current;
		node?.showModal();
		return () => node?.close();
	}, []);
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const values: Record<string, string | number> = { action };
		for (const [key, value] of new FormData(event.currentTarget))
			values[key] = String(value).trim();
		if (action === "editContact" && party) {
			values.personId = party.id;
			values.revision = party.revision;
		}
		if (!isProfile && lot && action !== "addProperty")
			values.propertyId = lot.id;
		if ((action === "editProperty" || action === "correctLot") && lot)
			values.revision = lot.revision;
		if (
			(action === "endRelationship" || action === "expectEnd") &&
			relationship
		)
			values.relationshipId = relationship.id;
		if (action === "addRelationship") {
			values.personId ??= "";
			values.representsId ??= "";
			values.residence ??= "unknown";
		}
		setBusy(true);
		setError("");
		try {
			const result = await saveRegister({ data: values });
			if (!result.ok) {
				setError(result.message);
				return;
			}
			toast.success("Record saved", {
				description: "message" in result ? result.message : undefined,
			});
			await done(result.id);
		} catch {
			setError("Could not confirm this change. Reload before trying again.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<dialog
			aria-labelledby="register-editor"
			className="m-auto max-h-[90dvh] w-[min(94vw,32rem)] overflow-y-auto rounded-xl border bg-card text-card-foreground shadow-xl backdrop:bg-black/50"
			ref={dialog}
			onCancel={(event) => {
				event.preventDefault();
				if (!busy) close();
			}}
		>
			<form onSubmit={submit} className="space-y-4 p-5">
				<div>
					<h2 className="text-xl font-semibold" id="register-editor">
						{headings[action]}
					</h2>
					<p className="mt-1 text-sm text-muted-foreground">
						{action === "editContact"
							? party?.name
							: action !== "addProperty" && action !== "addPerson" && lot
								? shortAddress(lot.streetAddress)
								: null}
					</p>
				</div>
				<fieldset
					disabled={busy}
					className="grid min-w-0 gap-3 text-sm font-medium"
				>
					{action === "correctLot" && (
						<>
							<label>
								Lot ID
								<input
									name="lotId"
									required
									maxLength={64}
									defaultValue={lot?.lotId}
									className={field}
								/>
							</label>
							<label>
								Reason
								<input
									name="reason"
									required
									maxLength={500}
									className={field}
								/>
							</label>
						</>
					)}
					{isProperty && (
						<>
							{action === "addProperty" && (
								<label>
									Lot ID
									<input
										name="lotId"
										required
										maxLength={64}
										className={field}
									/>
								</label>
							)}
							<label>
								Street address
								<input
									name="streetAddress"
									className={field}
									defaultValue={lot?.streetAddress}
									required
									maxLength={500}
								/>
							</label>
							<div className="grid grid-cols-2 gap-3">
								<label>
									Section
									<input
										name="section"
										className={field}
										defaultValue={lot?.section ?? ""}
										maxLength={80}
									/>
								</label>
								{data.canRegister ? (
									<label>
										Status
										<select
											name="status"
											defaultValue={lot?.status}
											className={field}
										>
											<option value="active">Active</option>
											<option value="inactive">Inactive</option>
										</select>
									</label>
								) : (
									<input type="hidden" name="status" value={lot?.status} />
								)}
							</div>
						</>
					)}
					{isProfile && (
						<>
							{action === "addPerson" && (
								<>
									<label>
										Type
										<select name="kind" className={field}>
											<option value="individual">Individual</option>
											<option value="trust">Trust</option>
											<option value="entity">Entity</option>
										</select>
									</label>
									<label>
										Full or legal name
										<input
											required
											name="name"
											maxLength={200}
											className={field}
										/>
									</label>
								</>
							)}
							<label>
								Email
								<input
									type="email"
									name="email"
									maxLength={254}
									className={field}
									defaultValue={party?.email ?? ""}
								/>
							</label>
							<label>
								Phone
								<input
									type="tel"
									name="phone"
									maxLength={50}
									className={field}
									defaultValue={party?.phone ?? ""}
								/>
							</label>
						</>
					)}
					{(isProfile || isProperty) && (
						<label>
							Mailing address, if different from the home address
							<textarea
								name="mailingAddress"
								rows={2}
								maxLength={500}
								className={field}
								defaultValue={(isProfile ? party : lot)?.mailingAddress ?? ""}
							/>
						</label>
					)}
					{action === "addRelationship" && (
						<>
							<label>
								Relationship
								<select
									name="role"
									className={field}
									value={role}
									onChange={(e) => setRole(e.target.value)}
								>
									{Object.entries(capacities).map(([value, label]) => (
										<option value={value} key={value}>
											{label}
										</option>
									))}
								</select>
							</label>
							{role !== "vacancy" && (
								<label>
									Person or entity
									<select
										name="personId"
										className={field}
										required
										defaultValue=""
									>
										<option value="">Choose from People</option>
										{data.parties.map((p) => (
											<option key={p.id} value={p.id}>
												{p.name} · {p.kind} · {p.email ?? p.id.slice(-6)}
											</option>
										))}
									</select>
								</label>
							)}
							{role === "owner" && (
								<label>
									Owner residence
									<select name="residence" className={field}>
										<option value="unknown">Unknown</option>
										<option value="resident">Resident</option>
										<option value="absentee">Absentee</option>
									</select>
								</label>
							)}
							{role === "representative" && (
								<label>
									Represents
									<select
										name="representsId"
										className={field}
										required
										defaultValue=""
									>
										<option value="">Choose an owner</option>
										{represented.map((owner) => (
											<option key={owner.id} value={owner.personId ?? ""}>
												{
													data.parties.find((p) => p.id === owner.personId)
														?.name
												}{" "}
												· {owner.startsOn ?? "Start date not recorded"}
											</option>
										))}
									</select>
								</label>
							)}
							<label>
								Start date
								<input
									type="date"
									name="startsOn"
									className={field}
									defaultValue={asOf}
									required
								/>
							</label>
						</>
					)}
					{(action === "endRelationship" || action === "expectEnd") &&
						relationship && (
							<p>
								{relationshipLabel(relationship, data)}
								{relationship.startsOn && ` · Since ${relationship.startsOn}`}
							</p>
						)}
					{(action === "addRelationship" || action === "endRelationship") && (
						<label>
							End date (first day no longer active)
							<input
								type="date"
								className={field}
								name="endsOn"
								max={
									relationship && relationship.role !== "vacancy"
										? data.today
										: undefined
								}
								required={action === "endRelationship"}
							/>
							{(relationship?.role ?? role) !== "vacancy" && (
								<span className="block text-sm font-normal text-muted-foreground">
									{action === "endRelationship"
										? "Saving ends the person’s access to this home."
										: "A day that has come ends the person’s access to this home. A later day is the expected end: you are reminded then, and access stays until somebody ends the relationship."}
								</span>
							)}
							{(relationship?.role ?? role) === "owner" && (
								<span className="block text-sm font-normal text-muted-foreground">
									For a home bought and sold on one day, enter the start date.
								</span>
							)}
						</label>
					)}
					{action === "expectEnd" && (
						<label>
							Expected end · optional
							<input
								type="date"
								className={field}
								name="expectedEnd"
								min={data.today}
								defaultValue={relationship?.expectedEnd ?? ""}
							/>
							<span className="block text-sm font-normal text-muted-foreground">
								A reminder, not a cut-off. Access stays until somebody ends the
								relationship.
							</span>
						</label>
					)}
					{action === "addRecord" && (
						<>
							<label>
								Record type
								<select
									name="kind"
									className={field}
									value={kind}
									onChange={(e) => setKind(e.target.value)}
								>
									<option value="letter">Letter</option>
									<option value="phone">Phone call</option>
									<option value="email">Email</option>
									<option value="meeting">Meeting</option>
									<option value="evidence">Evidence</option>
								</select>
							</label>
							<label>
								Date
								<input
									type="date"
									name="occurredOn"
									className={field}
									defaultValue={asOf}
									required
								/>
							</label>
							<label>
								Summary
								<textarea
									required
									name="summary"
									className={field}
									maxLength={1000}
									rows={3}
								/>
							</label>
							<label>
								Related record
								<select name="relationshipId" className={field}>
									<option value="">Property only</option>
									{history.map((row) => (
										<option key={row.id} value={row.id}>
											{relationshipLabel(row, data)}
											{row.startsOn && ` · ${row.startsOn}`}
										</option>
									))}
								</select>
							</label>
						</>
					)}
					{(action === "addRelationship" || action === "addRecord") && (
						<EvidenceField
							kind="property"
							label="Evidence"
							name="documentVersionId"
							empty="No document"
							options={data.evidence}
							required={kind === "evidence"}
							className={field}
						/>
					)}
				</fieldset>
				{error && (
					<p role="alert" className="text-sm text-destructive">
						{error}
					</p>
				)}
				<div className="flex justify-end gap-2">
					<button
						className={button}
						type="button"
						disabled={busy}
						onClick={close}
					>
						Cancel
					</button>
					<button className={primary} type="submit" disabled={busy}>
						{busy ? "Saving…" : "Save"}
					</button>
				</div>
			</form>
		</dialog>
	);
}
