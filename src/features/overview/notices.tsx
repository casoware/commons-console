import { useQueryClient } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { age, minor, stamp } from "../mail/view";
import { setNotificationRead } from "../notifications/notifications.functions";
import { line, Part } from "./parts";

type Row = {
	id: string;
	title: string;
	body: string;
	type: string;
	metadata: Record<string, unknown>;
	createdAt: string | Date;
};
/** What changed since this person last looked. Opening one marks it read. */
export function Notices({
	rows,
	thread,
}: {
	rows: Row[];
	// Opens a conversation here.
	thread?: (id: string) => void;
}) {
	const router = useRouter();
	const cache = useQueryClient();
	if (!rows.length) return null;
	const read = async (row: Row) => {
		const id = row.metadata.threadId;
		const mail = row.type.startsWith("mail.") && typeof id === "string";
		await setNotificationRead({ data: { id: row.id, read: true } });
		void cache.invalidateQueries({ queryKey: ["menu"] });
		if (mail && thread) thread(id);
		await router.invalidate();
	};
	return (
		<Part
			title="Since you last looked"
			all={<Link to="/app/notifications">All</Link>}
		>
			<ul className="divide-y">
				{rows.map((row) => (
					<li key={row.id}>
						<button
							type="button"
							className={line}
							title={
								row.type.startsWith("mail.") && thread
									? "Open and mark read"
									: "Mark read"
							}
							onClick={() => read(row).catch(() => {})}
						>
							<span className="min-w-0 flex-1">
								<span className="block break-words">{row.title}</span>
								<span className={`${minor} line-clamp-2 break-words`}>
									{row.body.split("\n\nOpen it: ")[0]}
								</span>
							</span>
							<time
								className={minor}
								title={stamp(row.createdAt)}
								suppressHydrationWarning
							>
								{age(row.createdAt)}
							</time>
						</button>
					</li>
				))}
			</ul>
		</Part>
	);
}
