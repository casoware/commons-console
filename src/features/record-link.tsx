import { Link } from "@tanstack/react-router";
import type { ComponentProps } from "react";
import type { Anchor } from "./correspondence/input";

type Kind = Anchor["kind"] | "bank";
const places: Record<Kind, { to: string; search?: Record<string, string> }> = {
	// Wherever the conversation is filed.
	thread: { to: "/app/inbox", search: { folder: "all", mailbox: "all" } },
	submission: { to: "/app/forms", search: { view: "submissions" } },
	person: { to: "/app/properties", search: { view: "people" } },
	property: { to: "/app/properties", search: { view: "properties" } },
	entry: { to: "/app/accounting", search: { section: "transactions" } },
	bank: { to: "/app/accounting", search: { section: "transactions" } },
	invoice: { to: "/app/billing", search: { view: "invoices" } },
	// The page finds out whether it is a payable or a reimbursement, and
	// whether a meeting is over.
	payable: { to: "/app/vendors" },
	vendor: { to: "/app/vendors", search: { view: "directory" } },
	resolution: { to: "/app/meetings" },
	matter: { to: "/app/matters" },
};
/**
 * A link that opens one record on its screen. The record is in the history
 * entry and not in the address.
 */
export function RecordLink({
	kind,
	id,
	...props
}: { kind: Kind; id: string } & Pick<
	ComponentProps<"a">,
	"className" | "children" | "title"
>) {
	const { to, search = {} } = places[kind];
	return (
		<Link
			{...props}
			to={to}
			search={search as never}
			state={kind === "thread" ? { thread: id } : { record: id }}
		/>
	);
}
