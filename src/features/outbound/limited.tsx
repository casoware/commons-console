import { IconMailPause } from "@tabler/icons-react";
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

const useLimits = (account: string) =>
	useQuery({
		queryKey: ["mail-limits", "status", account],
		queryFn: () => limitStatus(),
		refetchInterval: 60000,
		retry: false,
	}).data;
const settings = (text: string) => (
	<Link to="/app/settings" search={{ view: "mail" }} className="underline">
		{text}
	</Link>
);

/** A mark in the top bar while mail is limited, on the screens that send. */
export function LimitMark({ account }: { account: string }) {
	const path = useLocation({ select: ({ pathname }) => pathname });
	const here = sending.some((page) => path.startsWith(`/app/${page}`));
	const data = useLimits(account);
	if (!here || !data?.limited || data.ask !== null) return null;
	const more = data.manage
		? "Change in Settings"
		: "Other messages are held for a superuser.";
	return (
		<p
			role="status"
			title={`Preview: mail goes only to allowed addresses. ${more}`}
			className="flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-primary px-2 text-xs font-medium"
		>
			<IconMailPause size={16} aria-hidden />
			<span aria-hidden className="max-lg:hidden">
				{data.manage ? settings("Mail limited") : "Mail limited"}
			</span>
			<span className="sr-only">
				Preview: mail goes only to allowed addresses. {more}
			</span>
		</p>
	);
}

/**
 * Asks an administrator who receives mail until somebody answers. The server
 * tells a person without an office nothing.
 */
export function LimitQuestion({ account }: { account: string }) {
	const cache = useQueryClient();
	const data = useLimits(account);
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
	if (!data || ask === null) return null;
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
