import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { willHold } from "./model";
import { heldAmong, limitStatus } from "./outbound.functions";

// The screens that send mail.
const sending = [
	"properties",
	"billing",
	"announcements",
	"inbox",
	"access",
	"forms",
	"matters",
];

/** Shown to offices only. The server tells a person without one nothing. */
export function LimitBanner({ account }: { account: string }) {
	const path = useLocation({ select: ({ pathname }) => pathname });
	const here = sending.some((page) => path.startsWith(`/app/${page}`));
	const { data } = useQuery({
		queryKey: ["mail-limits", "status", account],
		queryFn: () => limitStatus(),
		enabled: here,
		refetchInterval: 60000,
		retry: false,
	});
	if (!here || !data?.limited) return null;
	return (
		<p
			role="status"
			className="mb-4 rounded-lg border border-l-4 border-l-primary bg-card px-3 py-2 text-sm"
		>
			<strong>Preview: mail goes only to allowed addresses.</strong>{" "}
			{data.manage ? (
				<Link to="/app/settings" hash="mail-limits" className="underline">
					Change in Settings
				</Link>
			) : (
				"Other messages are held for an administrator."
			)}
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
