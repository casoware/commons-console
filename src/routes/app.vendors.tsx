import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useLocation } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { button, primary } from "#/features/accounting/style";
import { Contracts } from "#/features/vendors/contracts";
import { Authority, Directory } from "#/features/vendors/directory";
import { command } from "#/features/vendors/input";
import { Payables, Record } from "#/features/vendors/payables";
import {
	applyChange,
	readDirectory,
} from "#/features/vendors/vendors.functions";
import { row, type Save } from "#/features/vendors/view";

export const Route = createFileRoute("/app/vendors")({
	validateSearch: z.object({
		vendor: z.uuid().optional(),
		tab: z.literal("Payables").optional().catch(undefined),
		payable: z.uuid().optional(),
		message: z.uuid().optional(),
	}),
	gcTime: 0,
	preload: false,
	component: VendorsPage,
});
function VendorsPage() {
	const { user, access } = Route.useRouteContext();
	const record = useLocation({ select: (at) => at.state.record });
	const { message, payable = record, tab } = Route.useSearch();
	return (
		<Workspace
			key={[user.id, access.officeId, message, payable].join("/")}
			actor={user.id}
			payable={payable}
			office={access.officeId}
			message={message}
			start={tab}
		/>
	);
}
function Workspace({
	payable,
	actor,
	office,
	message,
	start,
}: {
	payable?: string;
	actor: string;
	office: string | null;
	message?: string;
	start?: string;
}) {
	const [tab, setTab] = useState(
		payable
			? "Selected payable"
			: message
				? "Payables"
				: (start ?? "Directory"),
	);
	const [privateId, setPrivate] = useState<string>();
	const [notice, setNotice] = useState("");
	const [busy, setBusy] = useState(false);
	const mail = tab === "Payables" || tab === "Reimbursements";
	const selection = {
		contracts: tab === "Contracts",
		vendorId: privateId,
		private: !!privateId,
		mail,
		messageId: mail ? message : undefined,
	};
	const query = useQuery({
		queryKey: ["vendors", actor, office, selection],
		queryFn: () => readDirectory({ data: selection }),
		retry: false,
		gcTime: 0,
		refetchInterval: privateId ? false : 30000,
	});
	const data = query.data;
	const save: Save = async (candidate) => {
		if (busy) return false;
		setBusy(true);
		setNotice("");
		try {
			const parsed = command.safeParse(candidate);
			if (!parsed.success) {
				setNotice(
					"Check all required fields and use positive dollar amounts with up to two decimal places.",
				);
				return false;
			}
			const result = await applyChange({ data: parsed.data });
			setNotice(result.error ?? "Saved.");
			await query.refetch();
			return !result.error;
		} catch {
			setNotice("Could not confirm the change. Refresh before trying again.");
			return false;
		} finally {
			setBusy(false);
		}
	};
	if (query.isError) return <p role="alert">{query.error.message}</p>;
	if (!data) return <p>Loading vendors…</p>;
	const selected = data.bills.find((b) => b.id === payable);
	const tabs = [
		...(data.access.view ? ["Directory", "Contracts"] : []),
		...(payable && data.access.bills ? ["Selected payable"] : []),
		...(data.access.bills ? ["Payables", "Reimbursements"] : []),
		...(data.access.manage
			? ["Authority"]
			: data.access.conflict
				? ["Conflicts"]
				: []),
	];
	// Whoever only manages access has the one screen that sets limits.
	const shown = tabs.includes(tab) ? tab : tabs[0];
	return (
		<section className="grid min-w-0 gap-4 text-sm">
			<h1 className="text-2xl font-semibold">Vendors</h1>
			<div className={row}>
				{tabs.map((name) => (
					<button
						type="button"
						key={name}
						className={shown === name ? primary : button}
						aria-pressed={shown === name}
						onClick={() => {
							setTab(name);
							setPrivate(undefined);
							setNotice("");
						}}
					>
						{name}
					</button>
				))}
				<button
					type="button"
					className={button}
					onClick={() => query.refetch()}
				>
					Refresh
				</button>
			</div>
			{notice && (
				<p
					role="status"
					className="sticky top-(--below-bar) rounded-lg border bg-card p-3"
				>
					{notice}
				</p>
			)}
			<fieldset disabled={busy} className="grid min-w-0 gap-4">
				{shown === "Selected payable" &&
					(selected ? (
						<Record
							key={selected.id + selected.revision}
							b={selected}
							data={data}
							save={save}
						/>
					) : (
						<p>Payable unavailable.</p>
					))}
				{shown === "Contracts" && <Contracts data={data} save={save} />}
				{shown === "Directory" && (
					<Directory
						data={data}
						save={save}
						privateId={privateId}
						select={setPrivate}
					/>
				)}
				{mail && data.access.bills && (
					<Payables
						key={shown}
						data={data}
						save={save}
						reimburse={shown === "Reimbursements"}
						message={message}
					/>
				)}
				{(shown === "Authority" || shown === "Conflicts") && (
					<Authority data={data} save={save} />
				)}
			</fieldset>
		</section>
	);
}
