import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { field } from "../site/published";
import { destinationChoices, reviewerChoices } from "./forms.functions";
import { shared } from "./review-input";

export function Destination({
	selected,
	notify,
	assign = false,
}: {
	selected?: string;
	// The accounts a form tells about a submission. Only the editor asks for them.
	notify?: string[];
	assign?: boolean;
}) {
	const data = assign ? "forms.assign" : "forms.manage";
	const [route, setRoute] = useState(selected ?? "");
	const query = useQuery({
		queryKey: ["form-destination", data],
		queryFn: () => destinationChoices({ data }),
		retry: false,
		gcTime: 0,
	});
	return (
		<>
			<label>
				Route to
				<select
					className={field}
					name="route"
					value={route}
					onChange={(e) => setRoute(e.target.value)}
				>
					{route && !query.data?.some((r) => r.id === route) && (
						<option value={route}>
							{query.data ? "Unavailable assignment" : "Loading…"}
						</option>
					)}
					<option value="">Unassigned queue</option>
					{query.data?.map((row) => (
						<option key={row.id} value={row.id}>
							{row.label}
						</option>
					))}
				</select>
				{query.isError && <span role="alert">Could not load reviewers.</span>}
			</label>
			{notify &&
				(shared(route) ? (
					<Everyone key={route} route={route} />
				) : (
					<Notified key={route} route={route} selected={notify} />
				))}
		</>
	);
}

// Nobody is picked here: whoever can review on that day gets the email.
function Everyone({ route }: { route: string }) {
	const query = useQuery({
		queryKey: ["form-reviewers", route],
		queryFn: () => reviewerChoices({ data: route }),
		retry: false,
		gcTime: 0,
	});
	return (
		<div className="min-w-0 break-words">
			<p>
				All of them get an email when a submission arrives, and the first to
				take it is shown as handling it.
			</p>
			{query.data && (
				<p className="text-muted-foreground">
					{query.data.length
						? `Now: ${query.data.map((row) => row.label).join(", ")}`
						: "Nobody has the right to review submissions there now."}
				</p>
			)}
			{query.isError && <p role="alert">Could not load reviewers.</p>}
		</div>
	);
}

function Notified({ route, selected }: { route: string; selected: string[] }) {
	const query = useQuery({
		queryKey: ["form-reviewers", route],
		queryFn: () => reviewerChoices({ data: route }),
		enabled: !!route,
		retry: false,
		gcTime: 0,
	});
	return (
		<fieldset className="min-w-0 space-y-1">
			<legend>Tell by email when a submission arrives</legend>
			{/* Saving before the list arrives keeps the earlier choice. */}
			{route &&
				!query.data &&
				selected.map((id) => (
					<input key={id} type="hidden" name="notify" value={id} />
				))}
			{query.data?.map((row) => (
				<label key={row.id} className="flex items-start gap-2 break-words">
					<input
						type="checkbox"
						name="notify"
						value={row.id}
						defaultChecked={selected.includes(row.id)}
						className="mt-1"
					/>
					<span className="min-w-0">{row.label}</span>
				</label>
			))}
			{!route && (
				<p className="text-muted-foreground">
					Choose a reviewer or an inbox first. Nobody can review the unassigned
					queue.
				</p>
			)}
			{query.data?.length === 0 && (
				<p className="text-muted-foreground">
					Nobody has the right to review submissions there.
				</p>
			)}
			{query.isError && <p role="alert">Could not load reviewers.</p>}
		</fieldset>
	);
}
