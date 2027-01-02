import {
	createFileRoute,
	Outlet,
	redirect,
	useLoaderData,
	useLocation,
	useMatches,
} from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Section } from "#/components/section";
import { accessContext } from "#/features/access/access.functions";
import {
	type Context,
	contextFor,
	contextName,
} from "#/features/access/contexts";
import type { Level } from "#/features/access/levels";
import { screenNeeds, screenRefusal } from "#/features/access/screens";
import { actAs } from "#/features/access/selector";
import { getCurrentUser } from "#/features/account/account.functions";
import { ConfirmDialog } from "#/features/account/confirm";
import { button } from "#/features/account/security";
import { associationStatus } from "#/features/association/association.functions";
import { navigationFor } from "#/features/navigation";
import { CommunicationStep } from "#/features/properties/communication-view";
import { Shell } from "#/features/shell/shell";
import { safeInternalRedirect } from "#/lib/safe-redirect";

declare module "@tanstack/react-router" {
	interface StaticDataRouteOption {
		/** The page renders its own `Section`, with its own sidebar. */
		section?: true;
	}
}

export const Route = createFileRoute("/app")({
	beforeLoad: async ({ location }) => {
		const user = await getCurrentUser();
		if (!user)
			throw redirect({
				to: "/sign-in",
				search: { redirect: safeInternalRedirect(location.href) },
			});
		const [administration, access] = await Promise.all([
			associationStatus(),
			accessContext(),
		]);
		return { user, administration, access };
	},
	component: App,
});

/** A screen that what the person acts as now does not open. */
function Refused({
	reason,
	context,
	level,
}: {
	reason: string;
	// What opens it, if they have that.
	context?: Context;
	level: Level | null;
}) {
	const [failed, setFailed] = useState(false);
	if (!context) return <p role="alert">{reason}</p>;
	const name = contextName(context, level);
	return (
		<div className="space-y-3">
			<p role="alert">
				{failed
					? "Could not switch. Refresh to check your access."
					: `This opens as ${name}.`}
			</p>
			<button
				type="button"
				className={button}
				onClick={async () =>
					setFailed(
						!(await actAs(context, async () => window.location.reload()).catch(
							() => false,
						)),
					)
				}
			>
				Continue as {name}
			</button>
		</div>
	);
}

// The question waits for the next page. It does not interrupt work.
const unchanged = (access: Awaited<ReturnType<typeof accessContext>>) =>
	JSON.stringify({ ...access, asksCommunication: null });

function App() {
	const { user, administration, access } = Route.useRouteContext();
	const community = useLoaderData({ from: "__root__" })?.name;
	const groups = useMemo(
		() => navigationFor(access, administration),
		[access, administration],
	);
	const path = useLocation({ select: (at) => at.pathname.replace(/\/$/, "") });
	const own = useMatches({
		select: (matches) => matches.some((match) => match.staticData.section),
	});
	// Homes belong to the person and never to an office.
	const office = path === "/app/resident" && !!access.officeId;
	const refusal = office
		? "Your homes are not part of an office."
		: screenRefusal(path, access.actions);
	// Refresh the entire view when authority changes. Discard cached records
	// even when a replacement office still has some of the same actions.
	useEffect(() => {
		let active = true;
		const refresh = async () => {
			if (document.visibilityState !== "visible") return;
			try {
				const current = await accessContext();
				if (active && unchanged(access) !== unchanged(current))
					window.location.replace("/app");
			} catch {
				if (active && navigator.onLine) window.location.reload();
			}
		};
		const timer = window.setInterval(refresh, 30000);
		document.addEventListener("visibilitychange", refresh);
		return () => {
			active = false;
			window.clearInterval(timer);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, [access]);
	const name = community || access.displayName || "Commons Console";
	if (access.asksCommunication) return <CommunicationStep name={name} />;
	return (
		<>
			<Shell
				name={name}
				user={user}
				access={access}
				groups={groups}
				bare={own || !!refusal}
			>
				{refusal ? (
					<Section>
						<Refused
							reason={refusal}
							level={access.administration}
							context={
								office
									? "homeowner"
									: contextFor(access.rights, screenNeeds(path))
							}
						/>
					</Section>
				) : (
					<Outlet />
				)}
			</Shell>
			<ConfirmDialog
				email={user.email}
				authenticator={user.authenticator}
				byMail={user.byMail}
			/>
		</>
	);
}
