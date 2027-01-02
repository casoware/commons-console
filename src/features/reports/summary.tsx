import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { nameOf } from "#/features/references/names";
import { card } from "../billing/controls";
import { getMemberPackets } from "./reports.functions";
import { periodText } from "./statement";
import { OwnersPdf, Packet } from "./statement-view";

/** The statements that the board has published to owners. */
export function MemberPackets({ scope }: { scope: string }) {
	const result = useQuery({
		queryKey: ["member-packets", scope],
		queryFn: () => getMemberPackets(),
		gcTime: 0,
		retry: false,
	});
	const [opened, setOpened] = useState("");
	const rows = result.data?.result ?? [];
	return rows.length ? (
		<section className={card}>
			<h2 className="text-lg font-semibold">Financial statements</h2>
			{rows.map((row) => {
				const archive = nameOf(row.id);
				return (
					<details
						key={row.id}
						onToggle={(event) => {
							if (event.currentTarget.open) setOpened(row.id);
						}}
					>
						<summary>
							{periodText(row.from, row.to)}
							{row.outdated && " · out of date"}
						</summary>
						{opened === row.id && (
							<div className="space-y-3 py-3 text-sm">
								{archive && <OwnersPdf archive={archive}>PDF</OwnersPdf>}
								<Packet id={row.id} scope={scope} owners />
							</div>
						)}
					</details>
				);
			})}
		</section>
	) : null;
}
