import { fileDelivery } from "@formless63/file-delivery";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { db } from "#/db";
import { askedFor } from "#/features/references/references.server";
import { renderPdf } from "#/lib/pdf.server";
import { type Actor, requireActor } from "../access/access.server";
import { type Database, zone } from "../properties/access.server";
import { describeThreshold, settled, ties } from "./model";
import { chairDecisions } from "./outcome.server";
import { right, visible } from "./rights.server";
import { voteTallies as t, votes as v, voteCertificates } from "./schema";

export async function results(database: Database, a: Actor, id: string) {
	const [row] = await database
		.select({
			title: v.question,
			revision: v.revision,
			rules: v.rules,
			binding: v.binding,
			certifiedAt: v.certifiedAt,
			zone: sql<string>`${zone}`,
			at: t.createdAt,
			result: t.result,
			certificate: voteCertificates,
			decisions: chairDecisions,
		})
		.from(t)
		.innerJoin(v, eq(v.id, t.contestId))
		.leftJoin(voteCertificates, eq(voteCertificates.id, t.certificateId))
		.where(
			and(
				eq(v.id, id),
				visible(a),
				or(
					eq(v.status, "certified"),
					and(eq(v.binding, false), eq(v.status, "locked")),
					and(
						eq(v.status, "locked"),
						or(right(a, "count"), right(a, "certify")),
					),
				),
			),
		)
		.orderBy(desc(t.createdAt))
		.limit(1);
	if (!row) return null;
	const { title: q, result: r, rules, certificate: c } = row;
	const { selected, undecided, decision } = settled(r, row.decisions);
	const status = row.binding
		? row.certifiedAt
			? "Certified results"
			: "Preliminary count"
		: "Nonbinding poll";
	const bytes = await renderPdf(
		{
			title: q.title,
			reference: `${status} · v${row.revision}`,
			issuedAt: c?.confirmedAt ?? row.certifiedAt ?? row.at,
			sections: [
				{
					heading: c
						? "Secret ballot, counted outside the application"
						: "Recorded ballot",
					body: q.description,
				},
				{
					heading: "Quorum",
					body: `${rules.electorate} · ${r.represented} represented of ${r.eligible} eligible · ${rules.quorum} required · ${r.quorum ? "Reached" : "Not reached"}`,
				},
				{
					heading: "Count",
					body: [
						c
							? `${c.issued} ballots issued · ${c.returned} returned · ${c.spoiled} spoiled · ${c.abstained} blank or abstaining`
							: `${r.voted} cast · ${r.abstentions} abstentions`,
						...r.totals.map((t) => `${t.name} · ${t.votes}`),
					].join("\n"),
				},
				{
					heading: "Outcome",
					body: [
						`Threshold ${describeThreshold(rules)} (${r.base})`,
						`Selected · ${selected.join(", ") || "None"}`,
						undecided.length
							? `Tie · ${undecided.join(", ")} · ${ties[rules.tie]}`
							: "",
						decision
							? `Tie of ${r.tie.join(", ")} decided by ${decision.decidedBy} · ${decision.note}`
							: "",
					]
						.filter(Boolean)
						.join("\n"),
				},
				...(c
					? [
							{
								heading: c.correctsId ? "Corrected certificate" : "Certificate",
								body: [
									`Counted ${c.countedAt.toLocaleString("en-US", { timeZone: row.zone, timeZoneName: "short" })}`,
									c.procedure,
									...c.tellers.map(
										(teller) => `${teller.name} · ${teller.role}`,
									),
									c.note ?? "",
								]
									.filter(Boolean)
									.join("\n"),
							},
						]
					: []),
			],
		},
		row.zone,
	);
	const file = fileDelivery({
		contentType: "application/pdf",
		filename: "results.pdf",
		download: true,
		inlineTypes: [],
	});
	return new Response(new Uint8Array(bytes), {
		headers: { ...file.headers, "Cache-Control": "private, no-store" },
	});
}
export async function getResults({ request }: { request: Request }) {
	try {
		const response = await results(
			db,
			await requireActor(request.headers),
			await askedFor(db, request, "VOTE"),
		);
		if (response) return response;
	} catch {}
	return new Response(null, {
		status: 404,
		headers: { "Cache-Control": "private, no-store" },
	});
}
