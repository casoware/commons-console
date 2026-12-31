import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { HomeBilling } from "#/features/billing/home";
import { ResidentUpdates } from "#/features/meetings/community";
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
		return <p>Switch to your personal account to view your homes.</p>;
	if (query.isError)
		return (
			<p role="alert">Resident records unavailable. Refresh to try again.</p>
		);
	if (!data) return <p role="status">Loading homes…</p>;
	const { profile } = data;
	const term = search.trim().toLowerCase();
	const directory = data.directory.filter((row) =>
		Object.values(row).some((value) => value?.toLowerCase().includes(term)),
	);
	return (
		<section className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
			<h1 className="text-3xl font-semibold tracking-tight">My homes</h1>
			<OpenVotes scope={user.id} />
			<ResidentUpdates scope={user.id} />
			<MemberPackets scope={user.id} />
			{data.invitations.length > 0 && (
				<section className={panel}>
					<h2 className={heading}>Invitations</h2>
					{data.invitations.map((invite) => (
						<div
							key={invite.id}
							className="flex flex-wrap items-center justify-between gap-3"
						>
							<p>Invitation expires {invite.expiresOn}</p>
							{invite.claimedAt ? (
								<strong>Awaiting approval</strong>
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
			{data.homes.length === 0 ? (
				<p className={panel}>No approved homes.</p>
			) : (
				<ul className="grid gap-3 sm:grid-cols-2">
					{data.homes.map((row) => (
						<li key={row.id} className={panel}>
							<strong>Lot {row.lotId}</strong>
							<p>{row.streetAddress}</p>
						</li>
					))}
				</ul>
			)}
			{data.homes.length > 0 && (
				<HomeBilling homes={data.homes} userId={user.id} />
			)}
			{profile && (
				<>
					<div className={panel}>
						<h2 className={heading}>{profile.name}</h2>
						<p>
							{profile.email || "No contact email"} ·{" "}
							{profile.phone || "No phone"}
						</p>
						<p className="whitespace-pre-line">
							{profile.mailingAddress || "No mailing address"}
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
							<p>{term ? "No matching contacts." : "No shared contacts."}</p>
						)}
					</section>
				</>
			)}
		</section>
	);
}
