import { IconRefresh } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { SaidContext } from "#/components/dialog";
import {
	Filter,
	PageHeader,
	Section,
	TabLink,
	Tabs,
	useOrigin,
} from "#/components/section";
import { pageIn, useOpenRecord } from "#/features/references/record";
import { CheckEntry } from "#/features/vendors/check";
import { Contracts, NewContractRecord } from "#/features/vendors/contracts";
import {
	Conflicts,
	Directory,
	Limits,
	limitHint,
	NewConflict,
	NewVendor,
} from "#/features/vendors/directory";
import { command } from "#/features/vendors/input";
import { NewBill, Payables, payableStates } from "#/features/vendors/payables";
import {
	applyChange,
	readDirectory,
} from "#/features/vendors/vendors.functions";
import type { Save } from "#/features/vendors/view";

const views = [
	"directory",
	"retired",
	"contracts",
	"payables",
	"reimbursements",
	"conflicts",
	"authority",
] as const;
type View = (typeof views)[number];
export const Route = createFileRoute("/app/vendors")({
	staticData: { section: true },
	validateSearch: z.object({
		view: z.enum(views).optional().catch(undefined),
		// Payables and reimbursements in one state.
		state: z.enum(payableStates).optional().catch(undefined),
		// Vendors that nobody uses any more.
		retired: z.literal(true).optional().catch(undefined),
		// Opens the form for a check or payment.
		pay: z.literal(true).optional().catch(undefined),
	}),
	gcTime: 0,
	preload: false,
	component: VendorsPage,
});
function VendorsPage() {
	const { user, access } = Route.useRouteContext();
	return <Workspace key={`${user.id}/${access.officeId}`} />;
}
function Workspace() {
	const { user, access } = Route.useRouteContext();
	const { view, state, retired = false, pay } = Route.useSearch();
	const navigate = useNavigate();
	const record = useOpenRecord();
	// The message that a new bill is recorded from.
	const message = useOrigin();
	const has = (right: (typeof access.actions)[number]) =>
		access.actions.includes(right);
	// Whoever only manages access has the screens that set limits.
	const at: View =
		pageIn(views, view, record) ??
		(message ? "payables" : has("vendors.view") ? "directory" : "authority");
	const mail = at === "payables" || at === "reimbursements";
	const [privateId, setPrivate] = useState<string>();
	const [notice, setNotice] = useState("");
	const [busy, setBusy] = useState(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: both belong to the part that was open
	useEffect(() => {
		setPrivate(undefined);
		setNotice("");
	}, [at]);
	const selection = {
		contracts: at === "contracts",
		vendorId: privateId,
		private: !!privateId,
		mail,
		messageId: mail ? message : undefined,
	};
	const part = [at === "contracts", mail, selection.messageId].join();
	const query = useQuery({
		queryKey: ["vendors", user.id, access.officeId, part, selection],
		queryFn: () => readDirectory({ data: selection }),
		retry: false,
		gcTime: 0,
		refetchInterval: privateId ? false : 30000,
		// The directory stays while restricted details are opened or closed.
		placeholderData: (previous, from) =>
			from?.queryKey[3] === part ? previous : undefined,
	});
	// What stays must not show the restricted details of another vendor.
	const data =
		query.data && query.isPlaceholderData
			? { ...query.data, details: null }
			: query.data;
	const save: Save = async (candidate, done = "Saved.") => {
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
			setNotice(result.error ?? done);
			await query.refetch();
			return !result.error;
		} catch {
			setNotice("Could not confirm the change. Refresh before trying again.");
			return false;
		} finally {
			setBusy(false);
		}
	};
	const bills = (data?.bills ?? []).filter(
		(b) => (b.kind === "reimbursement") === (at === "reimbursements"),
	);
	const count = (kind: boolean) =>
		data?.bills.filter(
			(b) => b.state === "review" && (b.kind === "reimbursement") === kind,
		).length;
	return (
		<Section
			at={at}
			counts={{
				payables: count(false),
				reimbursements: count(true),
				conflicts: data?.conflicts.length,
			}}
			countLabel="to decide"
		>
			{query.isError ? (
				<p role="alert">{query.error.message}</p>
			) : !data ? (
				<p role="status">Loading vendors…</p>
			) : (
				<SaidContext value={notice}>
					<section className="grid min-w-0 gap-4 text-sm">
						<fieldset disabled={busy} className="contents">
							<PageHeader
								title={at === "directory" ? "Vendors" : undefined}
								hint={at === "authority" ? limitHint : undefined}
							>
								<button
									type="button"
									className="icon-button"
									aria-label="Refresh"
									title="Refresh"
									onClick={() => query.refetch()}
								>
									<IconRefresh size={18} aria-hidden />
								</button>
								{data.access.edit && at === "directory" && (
									<NewVendor data={data} save={save} />
								)}
								{data.access.edit && at === "contracts" && (
									<NewContractRecord data={data} save={save} />
								)}
								{data.access.conflict && at === "conflicts" && (
									<NewConflict data={data} save={save} />
								)}
								{at === "payables" && (
									<CheckEntry
										data={data}
										save={save}
										open={pay}
										closed={() =>
											pay &&
											void navigate({
												to: "/app/vendors",
												search: { view: at, state },
												replace: true,
											})
										}
									/>
								)}
								{mail && data.access.draft && (
									<NewBill
										key={`${at}/${message}`}
										data={data}
										save={save}
										reimburse={at === "reimbursements"}
										message={message}
									/>
								)}
							</PageHeader>
						</fieldset>
						{notice && (
							<p
								role="status"
								className="sticky top-(--below-bar) z-10 border-l-4 border-primary bg-background px-3 py-1.5"
							>
								{notice}
							</p>
						)}
						<fieldset disabled={busy} className="grid min-w-0 gap-4">
							{data.access.view && at === "contracts" && (
								<Contracts data={data} save={save} />
							)}
							{data.access.view && at === "directory" && (
								<>
									<Tabs label="Vendors">
										{[false, true].map((old) => (
											<TabLink
												key={String(old)}
												to="/app/vendors"
												search={{ view: at, retired: old || undefined }}
												current={retired === old}
												count={data.list.filter((v) => v.active !== old).length}
												countLabel="vendors"
											>
												{old ? "Retired" : "Active"}
											</TabLink>
										))}
									</Tabs>
									<Directory
										key={String(retired)}
										data={data}
										save={save}
										active={!retired}
										privateId={privateId}
										select={setPrivate}
									/>
								</>
							)}
							{mail && data.access.bills && (
								<Payables
									key={[at, state, message].join()}
									data={data}
									save={save}
									rows={bills.filter((b) => !state || b.state === state)}
									all={bills}
									reimburse={at === "reimbursements"}
									filter={
										<Filter
											label="State"
											className="capitalize"
											value={state ?? ""}
											choices={[
												{
													id: "" as const,
													label: "All",
													count: bills.length,
												},
												...payableStates.map((key) => ({
													id: key,
													label: key,
													count: bills.filter((b) => b.state === key).length,
												})),
											]}
											onChange={(key) =>
												void navigate({
													to: "/app/vendors",
													search: { view: at, state: key || undefined },
												})
											}
										/>
									}
								/>
							)}
							{at === "conflicts" && <Conflicts data={data} save={save} />}
							{data.access.manage && at === "authority" && (
								<Limits data={data} save={save} />
							)}
						</fieldset>
					</section>
				</SaidContext>
			)}
		</Section>
	);
}
