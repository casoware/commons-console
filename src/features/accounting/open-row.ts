import { useNavigate } from "@tanstack/react-router";
import { addressOf } from "#/features/references/kinds";
import { nameOf } from "#/features/references/names";
import { useBackToList } from "#/features/references/reference";
import type { Narrowed } from "./workspace";

/**
 * Opens a row of a list at the address of its record, and closes it without an
 * ID. The list stays narrowed as it is, or as `at` says.
 */
export function useOpenRow() {
	const navigate = useNavigate();
	const back = useBackToList();
	return (id: string, at?: Narrowed) => {
		const address = addressOf(nameOf(id) ?? "");
		if (!address) return back(at);
		void navigate({
			...address,
			// The record says which page it is on.
			search: ((search: Record<string, unknown>) => ({
				...search,
				...at,
				section: undefined,
			})) as never,
			resetScroll: false,
		});
	};
}
