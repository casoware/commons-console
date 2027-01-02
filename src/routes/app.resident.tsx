import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { PageHeader } from "#/components/section";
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

export const Route = createFileRoute("/app/resident")({
	// Administration has no homes. Those of the same person open as homeowner.
	beforeLoad: ({ context }) => {
		if (context.access.context === "administrator")
			throw redirect({ to: "/app", replace: true });
	},
	component: Resident,
});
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
			<ResidentUpdates scope={user.id} />
		</>
	);
	return (
		<section className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
			<PageHeader title="My homes">
				{profile && (
					<a className="text-sm underline" href="#profile">
						Profile and notification settings
					</a>
				)}
			</PageHeader>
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
