import { useState } from "react";
import { input } from "#/features/account/security";
import { finder } from "#/features/properties/address";
import type { Action } from "./permissions";
import { byArea, rightName, rightWords } from "./rights";

// Rights by area, with a search. A right that is hidden by the search stays
// chosen.
export function RightsField({
	options,
	chosen,
	change,
	held,
}: {
	options: readonly Action[];
	chosen: readonly Action[];
	change: (next: Action[]) => void;
	// What the person or office has already: how long, and whether more time can
	// be added.
	held?: (action: Action) => { note: string; always: boolean } | undefined;
}) {
	const [search, setSearch] = useState("");
	const found = finder(search);
	const open = (action: Action) => !held?.(action)?.always;
	const shown = byArea(
		options.filter((action) => found(rightWords(action))),
		(action) => action,
	);
	const set = (list: readonly Action[], on: boolean) =>
		change(options.filter((a) => (list.includes(a) ? on : chosen.includes(a))));
	return (
		<fieldset className="min-w-0 space-y-3 text-sm sm:col-span-2">
			<legend className="font-medium">
				Rights{chosen.length > 0 && ` · ${chosen.length} chosen`}
			</legend>
			<label className="block font-medium">
				Find a right
				<input
					type="search"
					className={input}
					value={search}
					onChange={(event) => setSearch(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter") event.preventDefault();
					}}
				/>
			</label>
			<div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
				{shown.map(({ area, rows }) => {
					const free = rows.filter(open);
					const all = free.length > 0 && free.every((a) => chosen.includes(a));
					return (
						<fieldset key={area} className="min-w-0">
							<legend className="flex w-full items-baseline justify-between gap-2 border-b pb-1 font-semibold">
								{area}
								{free.length > 1 && (
									<button
										type="button"
										className="font-normal underline underline-offset-4"
										onClick={() => set(free, !all)}
										aria-label={`${all ? "Clear" : "Choose"} all of ${area}`}
									>
										{all ? "Clear" : "All"}
									</button>
								)}
							</legend>
							{rows.map((action) => {
								const now = held?.(action);
								return (
									<label
										key={action}
										className="flex min-h-9 items-center gap-2"
									>
										<input
											type="checkbox"
											checked={chosen.includes(action)}
											disabled={now?.always}
											onChange={(event) => set([action], event.target.checked)}
										/>
										<span className="min-w-0">
											{rightName(action)}
											{now && (
												<span className="text-muted-foreground">
													{" "}
													· {now.note}
												</span>
											)}
										</span>
									</label>
								);
							})}
						</fieldset>
					);
				})}
			</div>
			{!shown.length && <p>No right matches.</p>}
		</fieldset>
	);
}
