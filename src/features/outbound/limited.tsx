import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { useState } from "react";
import { button } from "#/features/account/security";
import { willHold } from "./model";
import { confirmLimits, heldAmong, limitStatus } from "./outbound.functions";

// The screens that send mail.
const sending = [
	"properties",
	"billing",
	"announcements",
	"inbox",
	"access",
	"accounts",
	"forms",
	"matters",
];

/** Shown to offices only. The server tells a person without one nothing. */
export function LimitBanner({ account }: { account: string }) {
	const cache = useQueryClient();
	const path = useLocation({ select: ({ pathname }) => pathname });
	const here = sending.some((page) => path.startsWith(`/app/${page}`));
	const { data } = useQuery({
		queryKey: ["mail-limits", "status", account],
		queryFn: () => limitStatus(),
		refetchInterval: 60000,
		retry: false,
	});
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const ask = data?.ask ?? null;
	async function confirm() {
		if (ask === null || busy) return;
		setBusy(true);
		setFailed(false);
		try {
			// Somebody else may have answered or changed it. The fresh state tells.
			await confirmLimits({ data: ask });
			await cache.invalidateQueries({ queryKey: ["mail-limits"] });
		} catch {
			setFailed(true);
		} finally {
			setBusy(false);
		}
	}
	const settings = (text: string) => (
		<Link to="/app/settings" hash="mail-limits" className="underline">
			{text}
		</Link>
	);
	if (data && ask !== null)
		return (
			<section
				aria-label="Confirm who receives mail"
				className="mb-4 space-y-3 rounded-lg border border-l-4 border-l-primary bg-card p-3 text-sm"
			>
				<p>
					<strong>
						{data.limited
							? "Mail goes only to allowed addresses."
							: "Mail goes to everyone on file."}
					</strong>{" "}
					{data.limited
						? "Other messages are held under Operations. Is that right for now?"
						: "Owners and residents receive what this installation sends. Is that right?"}
				</p>
				<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
					<button
						type="button"
						className={button}
						disabled={busy}
						onClick={confirm}
					>
						{data.limited ? "Yes, keep mail limited" : "Yes, send to everyone"}
					</button>
					{settings("Change in Settings")}
					<span role="status" className="empty:hidden">
						{failed && "Could not save. Try again."}
					</span>
				</div>
			</section>
		);
	if (!here || !data?.limited) return null;
	return (
		<p
			role="status"
			className="mb-4 rounded-lg border border-l-4 border-l-primary bg-card px-3 py-2 text-sm"
		>
			<strong>Preview: mail goes only to allowed addresses.</strong>{" "}
			{data.manage
				? settings("Change in Settings")
				: "Other messages are held for an administrator."}
		</p>
	);
}

/** Says next to a send button how many of these recipients will be held. */
export function HeldNotice({
	addresses,
	separate,
}: {
	addresses: string[];
	// Each recipient gets a message of their own.
	separate?: boolean;
}) {
	const { data = [] } = useQuery({
		queryKey: ["mail-limits", "among", addresses],
		queryFn: () => heldAmong({ data: addresses }),
		enabled: !!addresses.length,
		gcTime: 0,
		retry: false,
	});
	const held = addresses.filter((x) => data.includes(x.toLowerCase())).length;
	// A message with one blocked recipient is held for all of them.
	if (!held) return null;
	return (
		<p role="status">
			{separate || addresses.length === 1
				? willHold(held, addresses.length)
				: `This message will be held for everyone, because mail is limited and ${held} of ${addresses.length} recipients ${held === 1 ? "is" : "are"} not allowed.`}
		</p>
	);
}
