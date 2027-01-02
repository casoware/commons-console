import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Actions, Dialog } from "#/components/dialog";
import { formatAmount } from "../accounting/journal";
import { button as plain } from "../accounting/style";
import { useHomeClosings } from "../forms/closings";
import { field, primary } from "../site/published";
import { confirmTransfer, previewTransfer } from "./register.functions";
export function Transfer({ id }: { id: string }) {
	const [open, toggle] = useState(false),
		[busy, setBusy] = useState(false),
		[message, notify] = useState("");
	const client = useQueryClient();
	const { data, isError, refetch } = useQuery({
		queryKey: ["property-register", "transfer", id],
		queryFn: () => previewTransfer({ data: id }),
		enabled: open,
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: false,
	});
	// What the board recorded about the sale that this follows.
	const closing = useHomeClosings(id).data?.find(
		(row) => row.outcome === "closed",
	);
	const owners = data?.existing.filter((r) => r.role === "owner");
	const party = (id?: string | null) => data?.parties.find((p) => p.id === id);
	const due = data?.balances,
		flag = !!(
			due &&
			(due.open.length || due.credits.length || due.pending.length)
		);
	async function save(e: FormEvent<HTMLFormElement>) {
		e.preventDefault();
		if (!data || busy) return;
		const f = new FormData(e.currentTarget),
			v = (name: string) => String(f.get(name) ?? ""),
			ids = (name: string) => f.getAll(name).map(String);
		setBusy(true);
		notify("");
		try {
			const result = await confirmTransfer({
				data: {
					propertyId: id,
					snapshot: data.snapshot,
					effective: v("effective"),
					reason: v("reason"),
					followup: v("followup"),
					sellers: ids("seller"),
					buyers: ids("buyer"),
					expires: v("expires"),
					documents: ids("document"),
					welcome: v("welcome"),
					confirmed: true,
				},
			});
			if (result.error) return notify(result.error);
			notify(
				result.pending.length
					? `Transfer recorded. Review invitations or arrange delivery for ${result.pending.map((id) => party(id)?.name).join(", ")}.`
					: "Transfer recorded. Buyer invitations sent for approval.",
			);
			toggle(false);
			await client.invalidateQueries({ queryKey: ["property-register"] });
			await client.invalidateQueries({ queryKey: ["closings"] });
		} catch {
			notify("Could not confirm. Refresh before trying again.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<section className="surface grid min-w-0 gap-3 text-sm">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className="text-lg font-semibold tracking-tight">
					Ownership transfer
				</h2>
				<button
					type="button"
					aria-haspopup="dialog"
					className={plain}
					onClick={() => {
						notify("");
						toggle(true);
					}}
				>
					Transfer this home
				</button>
			</div>
			{message && !open && <p role="status">{message}</p>}
			{open && (
				<Dialog title="Transfer this home" wide close={() => toggle(false)}>
					<div className="grid min-w-0 gap-3">
						{isError ? (
							<p>Transfer unavailable.</p>
						) : !data ? (
							<p>Checking the register…</p>
						) : (
							<>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<strong>Current outstanding items</strong>
									<button
										className={plain}
										type="button"
										onClick={() => refetch()}
									>
										Refresh balances
									</button>
								</div>
								{due?.open.map((b) => (
									<p key={b.invoice}>
										{b.invoice} · {formatAmount(b.remaining)}
									</p>
								))}
								{due?.credits.map((c) => (
									<p key={c.fund + c.payer}>
										Credit · {party(c.payer)?.name} ·{" "}
										{formatAmount(BigInt(c.cents))}
									</p>
								))}
								{!!due?.pending.length && (
									<p>
										{due.pending.length} pending payment attempts. Check
										settlement separately.
									</p>
								)}
								{!flag && <p>No open balances or pending payments.</p>}
								<form key={data.snapshot} onSubmit={save}>
									<fieldset className="grid min-w-0 gap-3" disabled={busy}>
										<label>
											Effective sale date
											<input
												className={field}
												type="date"
												required
												max={data.day}
												name="effective"
												defaultValue={closing?.closedOn ?? undefined}
											/>
										</label>
										<fieldset className="grid min-w-0 gap-2">
											<legend>
												Sellers and their representatives leave the property
											</legend>
											{owners?.map((o) => (
												<label key={o.id}>
													<input name="seller" type="checkbox" value={o.id} />{" "}
													{party(o.personId)?.name} · Since {o.startsOn}
												</label>
											))}
										</fieldset>
										<fieldset className="grid max-h-48 min-w-0 gap-2 overflow-auto">
											<legend>Buyers from the people register</legend>
											{closing?.details?.buyers && (
												<p className="text-muted-foreground">
													Reported with the closing: {closing.details.buyers}
												</p>
											)}
											{data.parties
												.filter(
													(p) => !owners?.some((o) => o.personId === p.id),
												)
												.sort((a, b) => a.name.localeCompare(b.name))
												.map((p) => (
													<label key={p.id}>
														<input type="checkbox" name="buyer" value={p.id} />{" "}
														{p.name} · {p.email ?? p.kind}
													</label>
												))}
										</fieldset>
										<label>
											Transfer evidence or recording reference
											<textarea name="reason" className={field} required />
										</label>
										<label>
											Unsettled items and responsible reviewer
											<textarea
												name="followup"
												className={field}
												required={flag}
											/>
										</label>
										<label>
											Buyer welcome message
											<textarea name="welcome" className={field} required />
										</label>
										{data.documents.map((d) => (
											<label key={d.id}>
												<input name="document" type="checkbox" value={d.id} />{" "}
												Include {d.name}
											</label>
										))}
										<label>
											Invitation expires
											<input
												type="date"
												className={field}
												name="expires"
												min={data.day}
												required
											/>
										</label>
										<p className="text-sm">
											Accounts require a claim and approval. Arrange separate
											delivery for entities or people without email.
										</p>
										<label>
											<input type="checkbox" required /> I verified title and
											reviewed open items. End seller access, recurring invoices
											and autopay on this home and invite the buyers.
										</label>
										<Actions>
											<button className={primary} type="submit">
												Confirm transfer
											</button>
										</Actions>
									</fieldset>
								</form>
								{data.history.map((item) => (
									<details key={item.id}>
										<summary>
											{item.effective} · {item.reason}
										</summary>
										<p>{item.followup}</p>
										<p>
											{item.balances.open.length} open invoices ·{" "}
											{item.balances.credits.length} credits ·{" "}
											{item.balances.pending.length} pending payments
										</p>
									</details>
								))}
							</>
						)}
						{message && <p role="alert">{message}</p>}
					</div>
				</Dialog>
			)}
		</section>
	);
}
