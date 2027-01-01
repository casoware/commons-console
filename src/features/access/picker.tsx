import { useState } from "react";
import { input } from "#/features/account/security";
import { finder } from "#/features/properties/address";

type Home = { id: string; name: string };

export function PropertyPicker({
	homes,
	required,
}: {
	homes: Home[];
	required: boolean;
}) {
	const [search, setSearch] = useState("");
	const [chosen, setChosen] = useState("");
	const term = search.trim();
	const found = finder(search);
	const matches = homes.filter((home) => found(home.name));
	// Keep the chosen home listed, so narrowing the search never changes it.
	const selected = homes.find((home) => home.id === chosen);
	const options =
		selected && !matches.includes(selected) ? [selected, ...matches] : matches;
	const empty = !term
		? "Choose a property"
		: matches.length
			? `Choose from ${matches.length} matching`
			: "No matching property";
	return (
		<fieldset className="grid min-w-0 gap-3 sm:col-span-2 sm:grid-cols-2">
			<label className="min-w-0 text-sm font-medium">
				Find a property by address
				<input
					type="search"
					className={input}
					value={search}
					onChange={(e) => setSearch(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter") e.preventDefault();
					}}
				/>
			</label>
			<label className="min-w-0 text-sm font-medium">
				Property
				<select
					name="propertyId"
					className={input}
					required={required}
					value={selected?.id ?? ""}
					onChange={(e) => setChosen(e.target.value)}
				>
					<option value="" disabled={required}>
						{required ? empty : "All properties"}
					</option>
					{options.map((home) => (
						<option key={home.id} value={home.id}>
							{home.name}
						</option>
					))}
				</select>
			</label>
		</fieldset>
	);
}
