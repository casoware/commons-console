import { useQuery } from "@tanstack/react-query";
import { field } from "../site/published";
import { destinationChoices } from "./forms.functions";

export function Destination({
	selected,
	assign = false,
}: {
	selected?: string;
	assign?: boolean;
}) {
	const data = assign ? "forms.assign" : "forms.manage";
	const query = useQuery({
		queryKey: ["form-destination", data],
		queryFn: () => destinationChoices({ data }),
		retry: false,
		gcTime: 0,
	});
	const disabled = !query.data;
	return (
		<label>
			Route to
			<select
				className={field}
				name="route"
				key={`${selected}-${disabled}`}
				defaultValue={selected ?? ""}
			>
				{selected && !query.data?.some((r) => r.id === selected) && (
					<option value={selected}>Unavailable assignment</option>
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
	);
}
