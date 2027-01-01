import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useLocation } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import {
	PageHeader,
	Section,
	SectionGroup,
	SectionLink,
} from "#/components/section";
import { button } from "#/features/accounting/style";
import { Contracts } from "#/features/vendors/contracts";
import { Conflicts, Directory, Limits } from "#/features/vendors/directory";
import { command } from "#/features/vendors/input";
import { Payables, payableStates } from "#/features/vendors/payables";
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
		vendor: z.uuid().optional(),
		// Older links open the payables with this.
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
	return <Workspace key={`${user.id}/${access.officeId}`} />;
}
function Workspace() {
	const { user, access } = Route.useRouteContext();
	const record = useLocation({ select: (at) => at.state.record });
	const { view, state, vendor, tab, message, ...search } = Route.useSearch();
	const payable = record ?? search.payable;
	const has = (right: (typeof access.actions)[number]) =>
		access.actions.includes(right);
	// Whoever only manages access has the screens that set limits.
	const at: View =
		view ??
		(tab || payable || message
			? "payables"
			: has("vendors.view")
				? "directory"
				: "authority");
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
	const selected = data?.bills.find((b) => b.id === payable);
	// A link to a bill does not say that it is a reimbursement.
	const open =
		at === "payables" && !view && selected?.kind === "reimbursement"
			? "reimbursements"
			: at;
	const bills = (data?.bills ?? []).filter(
		(b) => (b.kind === "reimbursement") === (open === "reimbursements"),
	);
	const count = (kind: boolean) =>
		data?.bills.filter((b) => (b.kind === "reimbursement") === kind).length;
	return (
		<Section
			at={open}
			counts={{
				directory: data?.list.filter((v) => v.active).length,
				retired: data?.list.filter((v) => !v.active).length,
				payables: count(false),
				reimbursements: count(true),
				conflicts: data?.conflicts.length,
			}}
			countLabel="records"
			nav={
				mail &&
				data?.access.bills && (
					<SectionGroup title="State">
						{[undefined, ...payableStates].map((key) => (
							<SectionLink
								key={key ?? ""}
								to="/app/vendors"
								search={{ view: open, state: key }}
								current={state === key}
								count={bills.filter((b) => !key || b.state === key).length}
								countLabel="records"
								className="capitalize"
							>
								{key ?? "All"}
							</SectionLink>
						))}
					</SectionGroup>
				)
			}
		>
			{query.isError ? (
				<p role="alert">{query.error.message}</p>
			) : !data ? (
				<p role="status">Loading vendors…</p>
			) : (
				<section className="grid min-w-0 gap-4 text-sm">
					<PageHeader
						title={
							open === "directory"
								? "Vendors"
								: open === "retired"
									? "Retired vendors"
									: undefined
						}
						detail={
							mail && state && <span className="capitalize">{state}</span>
						}
					>
						<button
							type="button"
							className={button}
							onClick={() => query.refetch()}
						>
							Refresh
						</button>
					</PageHeader>
					{notice && (
						<p
							role="status"
							className="sticky top-(--below-bar) z-10 rounded-lg border bg-card p-3"
						>
							{notice}
						</p>
					)}
					<fieldset disabled={busy} className="grid min-w-0 gap-4">
						{data.access.view && open === "contracts" && (
							<Contracts data={data} save={save} />
						)}
						{data.access.view &&
							(open === "directory" || open === "retired") && (
								<Directory
									key={open}
									data={data}
									save={save}
									active={open === "directory"}
									vendor={vendor}
									privateId={privateId}
									select={setPrivate}
								/>
							)}
						{mail && data.access.bills && (
							<>
								{payable && !selected && <p>Payable unavailable.</p>}
								<Payables
									key={[open, state, message, payable].join()}
									data={data}
									save={save}
									rows={bills.filter((b) => !state || b.state === state)}
									reimburse={open === "reimbursements"}
									message={message}
									first={payable}
								/>
							</>
						)}
						{open === "conflicts" && <Conflicts data={data} save={save} />}
						{data.access.manage && open === "authority" && (
							<Limits data={data} save={save} />
						)}
					</fieldset>
				</section>
			)}
		</Section>
	);
}
