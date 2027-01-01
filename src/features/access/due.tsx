import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Frame } from "#/components/frame";
import { displayDay } from "#/features/ownership/model";
import { shortAddress } from "#/features/properties/address";
import { relationshipRole } from "#/features/properties/editor";
import type { DueDecisions as Due } from "./review.server";
import { actAs } from "./selector";
import { zonedFormat } from "./time";

const row = "flex flex-wrap items-center justify-between gap-2 border-t py-3";
const action =
	"inline-flex min-h-9 items-center rounded-md border px-3 py-1.5 hover:bg-muted";

const home = {
	to: "/app/properties",
	search: { view: "properties" },
} as const;
// Opens a screen, and switches to the rights of their own first when those have
// what it needs.
function Open({
	here,
	property,
	children,
}: {
	here: boolean;
	// The property to open. Otherwise Offices and access.
	property?: string;
	children: string;
}) {
	const [failed, setFailed] = useState(false);
	const navigate = useNavigate();
	if (here)
		return (
			<Link
				{...(property
					? { ...home, state: { record: property } }
					: { to: "/app/access" })}
				className={action}
			>
				{children}
			</Link>
		);
	return (
		<button
			type="button"
			className={action}
			onClick={async () => {
				setFailed(
					!(await actAs("administrator", async () => {
						await navigate(
							property
								? { ...home, state: { record: property } }
								: { to: "/app/access" },
						);
						// Everything else shows what the other rights allow.
						window.location.reload();
					}).catch(() => false)),
				);
			}}
		>
			{failed ? "Could not switch. Try again" : children}
		</button>
	);
}

// On the overview: terms, rights and relationships that outlasted the day
// somebody expected them to end.
export function DueDecisions({ due, own }: { due: Due; own: string }) {
	const { seats, rights, homes, here } = due;
	if (!seats.length && !rights.length && !homes.length) return null;
	const away =
		!here && (seats.length || rights.length || homes.some((h) => !h.here));
	return (
		<Frame className="text-sm">
			<h2 className="text-base font-semibold">Decisions due</h2>
			<p className="mt-1 text-muted-foreground">
				Nobody has lost access. It lasts until somebody decides.
				{away && ` These open as ${own}.`}
			</p>
			<ul className="mt-2">
				{seats.map((seat) => (
					<li key={seat.id} className={row}>
						<span className="min-w-0 break-words">
							<strong>
								{seat.office} · {seat.name}
							</strong>{" "}
							· term expected to end{" "}
							{seat.expectedEnd &&
								zonedFormat(seat.zone).format(seat.expectedEnd)}
						</span>
						<Open here={here}>Extend, appoint or end</Open>
					</li>
				))}
				{rights.map((right) => (
					<li key={right.holder} className={row}>
						<span className="min-w-0 break-words">
							<strong>{right.holder}</strong> · {right.count}{" "}
							{right.count === 1 ? "right" : "rights"} to keep or end
						</span>
						<Open here={here}>Review</Open>
					</li>
				))}
				{homes.map((home) => (
					<li key={home.id} className={row}>
						<span className="min-w-0 break-words">
							<strong>
								{shortAddress(home.street)} · {home.name}
							</strong>{" "}
							· {relationshipRole(home)} expected until{" "}
							{displayDay(home.expectedEnd)}
						</span>
						<Open here={home.here} property={home.propertyId}>
							End or extend
						</Open>
					</li>
				))}
			</ul>
		</Frame>
	);
}
