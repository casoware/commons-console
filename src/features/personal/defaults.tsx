import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { button } from "#/features/account/security";
import type { Choice, NoticeKey } from "../notifications/catalog";
import { NoticeGrid } from "./fields";
import { readNoticeDefaults, saveNoticeDefaults } from "./personal.functions";

/** Which notices a new account starts with. */
export function NoticeDefaults() {
	const { data, refetch } = useQuery({
		queryKey: ["notice-defaults"],
		queryFn: () => readNoticeDefaults(),
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: false,
	});
	const [changed, setChanged] = useState<Partial<Record<NoticeKey, Choice>>>(
		{},
	);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	if (!data) return null;
	const rows = data.map((row) => ({ ...row, ...changed[row.notice] }));
	return (
		<form
			id="notice-defaults"
			className="grid min-w-0 gap-4 rounded-xl border bg-card p-4 text-sm sm:p-5"
			onSubmit={async (event) => {
				event.preventDefault();
				if (busy) return;
				setBusy(true);
				setMessage("");
				try {
					const answer = await saveNoticeDefaults({ data: rows });
					setMessage(
						answer.ok
							? "Saved for new accounts. Nobody who is here already was changed."
							: answer.message,
					);
					if (!answer.ok) return;
					await refetch();
					setChanged({});
				} catch {
					setMessage("Could not save. Refresh and try again.");
				} finally {
					setBusy(false);
				}
			}}
		>
			<h2 className="text-base font-semibold">Notices of a new account</h2>
			<p className="text-muted-foreground">
				People who are here already keep what they have. To change them, choose
				them under{" "}
				<Link to="/app/accounts" className="underline">
					Accounts
				</Link>{" "}
				and apply these defaults.
			</p>
			<NoticeGrid
				label="Notices of a new account"
				rows={rows}
				disabled={busy}
				turn={(notice, choice) => {
					setMessage("");
					setChanged({ ...changed, [notice]: choice });
				}}
			/>
			<div className="flex flex-wrap items-center gap-4">
				<output aria-live="polite">{message}</output>
				<button
					type="submit"
					className={`${button} ml-auto`}
					disabled={busy || !Object.keys(changed).length}
				>
					{busy ? "Saving…" : "Save defaults"}
				</button>
			</div>
		</form>
	);
}
