import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { SaveBar } from "#/components/settings";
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
			className="grid min-w-0 max-w-4xl gap-3 text-sm"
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
			<NoticeGrid
				label="Notices of a new account"
				rows={rows}
				disabled={busy}
				turn={(notice, choice) => {
					setMessage("");
					setChanged({ ...changed, [notice]: choice });
				}}
			/>
			<SaveBar
				label="Save defaults"
				busy={busy}
				disabled={!Object.keys(changed).length}
				message={message}
			/>
		</form>
	);
}
