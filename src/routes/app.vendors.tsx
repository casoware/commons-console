import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { button, primary } from "#/features/accounting/style";
import { Authority, Directory } from "#/features/vendors/directory";
import { command } from "#/features/vendors/input";
import { Payables } from "#/features/vendors/payables";
import {
	applyChange,
	readDirectory,
} from "#/features/vendors/vendors.functions";
import { row, type Save } from "#/features/vendors/view";

export const Route = createFileRoute("/app/vendors")({
	validateSearch: z.object({ message: z.uuid().optional() }),
	gcTime: 0,
	preload: false,
	component: VendorsPage,
});
function VendorsPage() {
	const { user, access } = Route.useRouteContext();
	const { message } = Route.useSearch();
	return (
		<Workspace
			key={[user.id, access.officeId, message].join("/")}
			actor={user.id}
			office={access.officeId}
			message={message}
		/>
	);
}
function Workspace({
	actor,
	office,
	message,
}: {
	actor: string;
	office: string | null;
	message?: string;
}) {
	const [tab, setTab] = useState(message ? "Payables" : "Directory");
	const [privateId, setPrivate] = useState<string>();
	const [notice, setNotice] = useState("");
	const [busy, setBusy] = useState(false);
	const mail = tab === "Payables" || tab === "Reimbursements";
	const selection = {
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
	if (query.isError) return <p>Vendor register unavailable.</p>;
	if (!data) return <p>Loading vendors…</p>;
	const tabs = [
		"Directory",
		...(data.access.bills ? ["Payables", "Reimbursements"] : []),
		...(data.access.manage ? ["Authority"] : []),
	];
	return (
		<section className="grid min-w-0 gap-4 text-sm">
			<h1 className="text-2xl font-semibold">Vendors</h1>
			<div className={row}>
				{tabs.map((name) => (
					<button
						type="button"
						key={name}
						className={tab === name ? primary : button}
						aria-pressed={tab === name}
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
				<p role="status" className="sticky top-1 rounded-lg border bg-card p-3">
					{notice}
				</p>
			)}
			<fieldset disabled={busy} className="grid min-w-0 gap-4">
				{tab === "Directory" && (
					<Directory
						data={data}
						save={save}
						privateId={privateId}
						select={setPrivate}
					/>
				)}
				{mail && data.access.bills && (
					<Payables
						key={tab}
						data={data}
						save={save}
						reimburse={tab === "Reimbursements"}
						message={message}
					/>
				)}
				{tab === "Authority" && data.access.manage && (
					<Authority data={data} save={save} />
				)}
			</fieldset>
		</section>
	);
}
