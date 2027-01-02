import { fileDelivery } from "@formless63/file-delivery";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "#/db";
import { askedFor } from "#/features/references/references.server";
import { transferConfig } from "#/integrations/import-export/config.server";
import { exportCsv } from "#/integrations/import-export/csv.server";
import { type Actor, requireActor } from "../access/access.server";
import { type Database, ensure } from "../properties/access.server";
import { sortHomes } from "../properties/address";
import { pseudonym } from "./model";
import { right } from "./rights.server";
import { entitlement } from "./roll.server";
import {
	ballotIssues,
	voteHistory as history,
	votingSeats as s,
	votes as v,
} from "./schema";

export const voterListInput = z.strictObject({
	id: z.uuid(),
	// "opaque" and "address" leave the association. "key" stays with the
	// registrar and says which home each identifier stands for.
	names: z.enum(["opaque", "address", "key"]),
	// A mail domain of the association with one alias for each identifier.
	domain: z
		.string()
		.regex(/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/)
		.optional(),
});
// The characters Belenios accepts in a user name.
const plain = (label: string) =>
	label
		.normalize("NFKD")
		.replace(/[^A-Za-z0-9._ -]+/g, "")
		.trim()
		.replace(/ +/g, "-");

// The homes that hold an online credential, as a voter list for the separate
// election server: "address,username,weight", one line each. The list names no
// person. The export is recorded with its form.
export async function voterList(
	database: Database,
	a: Actor,
	raw: z.infer<typeof voterListInput>,
) {
	const x = voterListInput.parse(raw);
	return database.transaction(async (tx) => {
		const [event] = await tx
			.select({ id: v.id })
			.from(v)
			.where(
				and(
					eq(v.id, x.id),
					eq(v.method, "outside"),
					eq(v.status, "open"),
					right(a, "register"),
				),
			)
			.for("share");
		ensure(event);
		const rows = await tx
			.select({
				id: ballotIssues.id,
				propertyId: s.propertyId,
				label: s.label,
				votes: s.votes,
				holder: sql<string>`coalesce((select coalesce(vote_proxy.holder_name,account.name)||' (proxy)' from vote_proxy left join voting_delegate on voting_delegate.id=vote_proxy.delegate_id left join "user" account on account.id=voting_delegate.user_id where vote_proxy.id=${ballotIssues.proxyId}),
 (select string_agg(holder.name,'; ' order by holder.name) from voting_authority holder where holder.seat_id=${s.id} and (${s.designated} is null or ${s.designated}=holder.id)))`,
			})
			.from(ballotIssues)
			.innerJoin(s, eq(s.id, ballotIssues.seatId))
			.innerJoin(v, eq(v.id, s.contestId))
			.where(
				and(
					eq(s.contestId, x.id),
					right(a, "register"),
					eq(ballotIssues.channel, "online"),
					isNull(ballotIssues.voidedAt),
				),
			);
		ensure(rows.length, "Mark the homes that get an online credential first.");
		// Opaque lists go out in the order of the identifiers. Street order would
		// say which is which.
		const voters = rows.map((row) => ({
			...row,
			home: entitlement(row),
			name: x.names === "address" ? plain(entitlement(row)) : pseudonym(row.id),
		}));
		const names = new Set(voters.map((voter) => voter.name.toLowerCase()));
		ensure(
			names.size === voters.length && !names.has(""),
			"Two homes would get the same name. Use opaque identifiers.",
		);
		const ordered =
			x.names === "opaque"
				? voters.sort((l, r) => (l.name < r.name ? -1 : 1))
				: sortHomes(voters, (voter) => voter.home);
		await tx.insert(history).values({
			contestId: x.id,
			action: "voter list",
			note: `${voters.length} · ${x.names}`,
			createdBy: a.userId,
		});
		if (x.names === "key")
			return exportCsv(
				ordered.map((voter) => [
					voter.name,
					voter.home,
					voter.holder,
					voter.votes,
				]),
				["identifier", "home", "issued to", "votes"],
				transferConfig(),
			).toString();
		return ordered
			.map(
				({ name, votes }) =>
					`${x.domain ? `${name}@${x.domain}` : ""},${name},${votes}\n`,
			)
			.join("");
	});
}
export async function getVoterList({ request }: { request: Request }) {
	const headers = { "Cache-Control": "private, no-store" };
	try {
		const input = voterListInput.parse({
			...Object.fromEntries(new URL(request.url).searchParams),
			ref: undefined,
			id: await askedFor(db, request, "VOTE"),
		});
		const text = await voterList(
			db,
			await requireActor(request.headers),
			input,
		);
		const key = input.names === "key";
		const file = fileDelivery({
			contentType: key ? "text/csv" : "text/plain",
			filename: key ? "identifier-key.csv" : "voters.txt",
			download: true,
			inlineTypes: [],
		});
		return new Response(text, { headers: { ...file.headers, ...headers } });
	} catch {
		return new Response(null, { status: 404, headers });
	}
}
