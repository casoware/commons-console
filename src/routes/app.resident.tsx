import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { HomeBilling } from "#/features/billing/home";
import { ResidentUpdates } from "#/features/meetings/community";
import { displayDay } from "#/features/ownership/model";
import { finder } from "#/features/properties/address";
import { field, primary } from "#/features/properties/editor";
import {
	ActionForm,
	heading,
	Preferences,
	panel,
} from "#/features/properties/preferences";
import { readResident } from "#/features/properties/register.functions";
import { MemberPackets } from "#/features/reports/summary";
import { OpenVotes } from "#/features/voting/controls";

export const Route = createFileRoute("/app/resident")({ component: Resident });
function Resident() {
	const { user, access } = Route.useRouteContext();
	const [selected, setSelected] = useState("");
	const [search, setSearch] = useState("");
	const query = useQuery({
		queryKey: ["resident", user.id, access.officeId],
		queryFn: () => readResident(),
		gcTime: 0,
		retry: false,
		enabled: !access.officeId,
	});
	const data = query.data;
	if (access.officeId)
		return <p>Choose Homeowner at the top to view your homes.</p>;
	if (query.isError)
		return (
			<p role="alert">Resident records unavailable. Refresh to try again.</p>
		);
	if (!data) return <p role="status">Loading homes…</p>;
	const { profile } = data;
	const home = data.homes.find((row) => row.id === selected) ?? data.homes[0];
	const found = finder(search);
	const directory = data.directory.filter((row) =>
		found(...Object.values(row)),
	);
	const community = (
		<>
			<OpenVotes scope={user.id} />
			<nav
				aria-label="Resident services"
				className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg border bg-card px-4 py-1 text-sm font-medium text-primary [&_a]:py-2 [&_a]:underline [&_a]:underline-offset-2"
			>
				<Link to="/app/documents">Published records</Link>
				<Link to="/app/forms">Forms and submission status</Link>
				<Link to="/app/notifications">Messages and notifications</Link>
				<Link to="/app/meetings">Meetings</Link>
				{profile && <a href="#profile">Profile and notification settings</a>}
				<Link to="/app/security">Account security</Link>
			</nav>
			<ResidentUpdates scope={user.id} />
		</>
	);
	return (
		<section className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
			<h1 className="text-3xl font-semibold tracking-tight">My homes</h1>
			{home && (
				<div id="billing" className="space-y-3">
					{data.homes.length > 1 && (
						<label className="block text-sm font-medium">
							Selected property
							<select
								className={`${field} max-w-full`}
								value={home.id}
								onChange={(event) => setSelected(event.target.value)}
							>
								{data.homes.map((row) => (
									<option value={row.id} key={row.id}>
										{row.name}
									</option>
								))}
							</select>
						</label>
					)}
					<HomeBilling
						key={home.id}
						userId={user.id}
						home={home}
						today={data.today}
					>
						{community}
					</HomeBilling>
				</div>
			)}
			{!home && community}
			<MemberPackets scope={user.id} />
			{data.invitations.length > 0 && (
				<section className={panel}>
					<h2 className={heading}>Access to your homes</h2>
					{data.invitations.map((invite) => (
						<div
							key={invite.id}
							className="flex flex-wrap items-center justify-between gap-3"
						>
							<p>
								<strong>{invite.home}</strong> · {invite.capacity}
								<span className="block text-muted-foreground">
									{invite.claimedAt
										? "You asked for access. A board member approves it, and you get a notice then."
										: `The invitation ends on ${displayDay(invite.expiresOn)}.`}
								</span>
							</p>
							{invite.claimedAt ? (
								<strong>Waiting for approval</strong>
							) : (
								<ActionForm
									values={{ action: "claim", invitationId: invite.id }}
								>
									<button className={primary} type="submit">
										Claim invitation
									</button>
								</ActionForm>
							)}
						</div>
					))}
				</section>
			)}
			{!home && <p className={panel}>No approved homes.</p>}
			{profile && (
				<>
					<div id="profile" className={panel}>
						<h2 className={heading}>{profile.name}</h2>
						<p>
							{profile.email || "No contact email"} ·{" "}
							{profile.phone || "No phone"}
						</p>
						<p className="whitespace-pre-line">
							{profile.homeAddress
								? `${profile.homeAddress} · Home address`
								: profile.mailingAddress || "No mailing address"}
						</p>
					</div>
					<Preferences profile={profile} data={data} />
					<section className={panel}>
						<h2 className={heading}>Resident directory</h2>
						<input
							type="search"
							className={field}
							aria-label="Search shared contacts"
							placeholder="Search shared contacts"
							value={search}
							onChange={(event) => setSearch(event.target.value)}
						/>
						{directory.length ? (
							<ul className="divide-y">
								{directory.map((row) => (
									<li
										key={JSON.stringify(row)}
										className="grid gap-2 py-3 sm:grid-cols-2"
									>
										<strong>{row.name}</strong>
										<div>
											{row.email && <p>{row.email}</p>}
											{row.phone && <p>{row.phone}</p>}
											{row.mailingAddress && (
												<p className="whitespace-pre-line">
													{row.mailingAddress}
												</p>
											)}
										</div>
									</li>
								))}
							</ul>
						) : (
							<p>
								{search.trim()
									? "No matching contacts."
									: "No shared contacts."}
							</p>
						)}
					</section>
				</>
			)}
		</section>
	);
}
