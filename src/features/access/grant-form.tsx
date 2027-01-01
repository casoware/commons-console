import { useState } from "react";
import { button, input } from "#/features/account/security";
import { holdings, type Register, until } from "./holdings";
import {
	type Action,
	actions,
	allowed,
	type Change,
	grantError,
	type Role,
	roles,
} from "./permissions";
import { PropertyPicker } from "./picker";
import { RightsField } from "./rights-field";
import { ExpectedEnd, readPeriod, StartsAt, StopsAt } from "./times";

const label = "min-w-0 text-sm font-medium";
export const roleNames: Record<string, string> & Record<Role, string> = {
	administrator: "A person, by name",
	board: "Board member, personally",
	owner: "Owner",
	resident: "Resident",
	accountant: "Accountant",
	officer: "Officer",
	committee: "Committee",
	visitor: "Website visitor",
};
export function GrantForm({
	data,
	zone,
	dates,
	busy,
	save,
	refuse,
}: {
	data: Register;
	zone: string;
	dates: Intl.DateTimeFormat;
	busy: boolean;
	save: (change: Change) => void;
	refuse: (reason: string) => void;
}) {
	const [role, setRole] = useState<Role>("officer");
	const [subject, setSubject] = useState("");
	const [mailboxId, setMailbox] = useState("");
	const [chosen, setChosen] = useState<Action[]>([]);
	const isOffice = role === "officer" || role === "committee";
	const ofHome = role === "owner" || role === "resident";
	const mail = (action: Action) => action.startsWith("mailbox.");
	const options = actions.filter(
		(action) =>
			allowed(role, action) &&
			mail(action) === !!mailboxId &&
			!action.startsWith("accounts."),
	);
	const mayMail = actions.some(
		(action) => mail(action) && allowed(role, action),
	);
	const current = holdings(
		data.permissions.filter(
			(g) =>
				g.role === role &&
				(isOffice ? g.officeId : g.userId) === (subject || null) &&
				(g.mailboxId ?? "") === mailboxId &&
				!g.propertyId,
		),
	);
	const administers = chosen.includes("access.manage");
	const subjects = isOffice
		? data.positions
				.filter((o) => o.kind === role)
				.map((o) => ({ id: o.id, name: o.title }))
		: data.accounts
				.filter((a) => !a.closed)
				.map((a) => ({ id: a.id, name: `${a.name} · ${a.email}` }));
	return (
		<form
			className="grid min-w-0 gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2"
			onSubmit={(event) => {
				event.preventDefault();
				const form = new FormData(event.currentTarget);
				if (!chosen.length) return refuse("Choose at least one right.");
				const change = {
					kind: "grant" as const,
					role,
					actions: chosen,
					...(subject && { [isOffice ? "officeId" : "userId"]: subject }),
					...(mailboxId && { mailboxId }),
					propertyId: String(form.get("propertyId") ?? "") || undefined,
					...readPeriod(form, zone),
				};
				const issue = grantError(change);
				if (issue) return refuse(issue);
				save(change);
			}}
		>
			<h2 className="font-semibold sm:col-span-2">Grant rights</h2>
			<label className={label}>
				Role
				<select
					className={input}
					value={role}
					onChange={(event) => {
						setRole(event.target.value as Role);
						setSubject("");
						setMailbox("");
						setChosen([]);
					}}
				>
					{roles.map((r) => (
						<option value={r} key={r}>
							{roleNames[r]}
						</option>
					))}
				</select>
			</label>
			{role !== "visitor" && (
				<label className={label}>
					{isOffice ? "Office or committee" : "Account"}
					<select
						required
						className={input}
						value={subject}
						onChange={(event) => {
							setSubject(event.target.value);
							setChosen([]);
						}}
					>
						<option disabled value="">
							{isOffice ? "Choose a position" : "Choose a person"}
						</option>
						{subjects.map((row) => (
							<option key={row.id} value={row.id}>
								{row.name}
							</option>
						))}
					</select>
				</label>
			)}
			{mayMail && data.boxes.some((b) => !b.retired) && (
				<label className={label}>
					Applies to
					<select
						className={input}
						value={mailboxId}
						onChange={(event) => {
							setMailbox(event.target.value);
							setChosen([]);
						}}
					>
						<option value="">The association</option>
						{data.boxes
							.filter((b) => !b.retired)
							.map((b) => (
								<option key={b.id} value={b.id}>
									Mailbox {b.title} · {b.address}
								</option>
							))}
					</select>
				</label>
			)}
			<RightsField
				options={options}
				chosen={chosen}
				change={setChosen}
				held={(action) => {
					const row = subject && current.find((r) => r.action === action);
					if (!row || row.until === undefined) return;
					return {
						note: `held, ${until(row.until, dates)}`,
						always: !row.until,
					};
				}}
			/>
			{(ofHome ||
				(chosen.length > 0 &&
					chosen.every((action) => action.startsWith("properties.")))) && (
				<PropertyPicker
					homes={ofHome ? data.homes.filter((h) => h.active) : data.homes}
					required={ofHome}
				/>
			)}
			<StartsAt />
			{role === "board" && <ExpectedEnd />}
			{!administers && (
				<StopsAt
					zone={zone}
					what={
						chosen.length > 1
							? "These rights stop by themselves"
							: "This right stops by itself"
					}
				/>
			)}
			{administers && (
				<p className="text-sm sm:col-span-2">
					This grants full administration. A successor can revoke your
					administration after accepting responsibility.
				</p>
			)}
			<button
				type="submit"
				className={`${button} self-end justify-self-start`}
				disabled={busy || !chosen.length}
			>
				Grant {chosen.length || ""} {chosen.length === 1 ? "right" : "rights"}
			</button>
		</form>
	);
}
