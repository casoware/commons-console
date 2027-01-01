import type { readAccess } from "./access.functions";
import { byArea, rightName } from "./rights";
import { heldUntil } from "./spans";

export type Register = NonNullable<Awaited<ReturnType<typeof readAccess>>>;
export type Grant = Register["permissions"][number];

export const until = (end: Date | null, dates: Intl.DateTimeFormat) =>
	end ? `stops by itself ${dates.format(end)}` : "no end date";
export const live = (grant: Grant, now = new Date()) =>
	!grant.revokedAt && (!grant.endsAt || grant.endsAt > now);
// Where a right counts, if not for the whole association.
export function scopeName(
	{ boxes, homes }: Pick<Register, "boxes" | "homes">,
	of: { mailboxId: string | null; propertyId?: string | null },
) {
	if (of.mailboxId)
		return boxes.find((b) => b.id === of.mailboxId)?.title ?? "Closed mailbox";
	if (of.propertyId)
		return (
			homes.find((h) => h.id === of.propertyId)?.name ??
			"Property not in the register"
		);
}
// Grants of one right that follow each other count as one.
export function holdings(grants: readonly Grant[], now = new Date()) {
	const rights = new Map<string, Grant[]>();
	for (const grant of grants.filter((g) => live(g, now))) {
		const key = `${grant.action} ${grant.mailboxId} ${grant.propertyId}`;
		rights.set(key, [...(rights.get(key) ?? []), grant]);
	}
	return [...rights].map(([key, own]) => ({
		key,
		action: own[0].action,
		mailboxId: own[0].mailboxId,
		propertyId: own[0].propertyId,
		until: heldUntil(own, now),
		from: own.map((g) => g.startsAt).sort((a, b) => +a - +b)[0],
	}));
}
// The dates that most rights of a list share, so that only others repeat them.
export function usualNote(notes: readonly string[]) {
	const counts = new Map<string, number>();
	for (const note of notes) counts.set(note, (counts.get(note) ?? 0) + 1);
	const [note, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
	if (!note || (count < 2 && notes.length > 1)) return;
	return { note, text: count < notes.length ? `${note} unless stated` : note };
}
// What an office holds and until when, by area.
export function Holdings({
	data,
	officeId,
	dates,
}: {
	data: Register;
	officeId: string;
	dates: Intl.DateTimeFormat;
}) {
	const rows = holdings(
		data.permissions.filter((g) => g.officeId === officeId),
	);
	if (!rows.length) return <p className="mt-2 text-sm">Holds no rights.</p>;
	const ends = rows.flatMap((row) => row.until ?? []).sort((a, b) => +a - +b);
	const words = (row: (typeof rows)[number]) =>
		row.until === undefined
			? `from ${dates.format(row.from)}`
			: until(row.until, dates);
	const usual = usualNote(rows.map(words));
	return (
		<details className="mt-2 text-sm">
			<summary className="cursor-pointer">
				Holds {rows.length} {rows.length === 1 ? "right" : "rights"} ·{" "}
				{usual
					? usual.text
					: ends.length
						? `first one stops by itself ${dates.format(ends[0])}`
						: "no end date"}
			</summary>
			<div className="mt-2 grid gap-x-6 gap-y-3 sm:grid-cols-2">
				{byArea(rows, (row) => row.action).map(({ area, rows }) => (
					<section key={area} className="min-w-0">
						<h4 className="border-b pb-1 font-medium">{area}</h4>
						<ul>
							{rows.map((row) => (
								<li key={row.key} className="py-1">
									{[rightName(row.action), scopeName(data, row)]
										.filter(Boolean)
										.join(" · ")}
									{words(row) !== usual?.note && (
										<span className="text-muted-foreground">
											{" "}
											· {words(row)}
										</span>
									)}
								</li>
							))}
						</ul>
					</section>
				))}
			</div>
		</details>
	);
}
