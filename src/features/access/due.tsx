import { Link } from "@tanstack/react-router";
import { displayDay } from "#/features/ownership/model";
import { shortAddress } from "#/features/properties/address";
import { relationshipRole } from "#/features/properties/editor";
import type { dueReviews } from "./access.functions";
import { zonedFormat } from "./time";

type Due = Awaited<ReturnType<typeof dueReviews>>;
const row = "flex flex-wrap items-center justify-between gap-2 border-t py-3";
const action =
	"inline-flex min-h-9 items-center rounded-md border px-3 py-1.5 hover:bg-muted";

// On the overview: terms, rights and relationships that outlasted the day
// somebody expected them to end.
export function DueDecisions({ due }: { due: Due }) {
	const { seats, rights, homes } = due;
	if (!seats.length && !rights.length && !homes.length) return null;
	return (
		<section className="rounded-xl border-2 border-primary bg-card p-4 text-sm">
			<h2 className="text-base font-semibold">Decisions due</h2>
			<p className="mt-1 text-muted-foreground">
				Nobody has lost access. It lasts until somebody decides.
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
						<Link to="/app/access" className={action}>
							Extend, appoint or end
						</Link>
					</li>
				))}
				{rights.map((right) => (
					<li key={right.holder} className={row}>
						<span className="min-w-0 break-words">
							<strong>{right.holder}</strong> · {right.count}{" "}
							{right.count === 1 ? "right" : "rights"} to keep or end
						</span>
						<Link to="/app/access" className={action}>
							Review
						</Link>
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
						<Link
							to="/app/properties"
							search={{ property: home.propertyId }}
							className={action}
						>
							End or extend
						</Link>
					</li>
				))}
			</ul>
		</section>
	);
}
