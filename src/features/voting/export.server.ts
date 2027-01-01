import { fileDelivery } from "@formless63/file-delivery";
import { and, desc, eq, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "#/db";
import { renderPdf } from "#/lib/pdf.server";
import { type Actor, requireActor } from "../access/access.server";
import type { Database } from "../properties/access.server";
import { describeThreshold } from "./model";
import { right, visible } from "./rights.server";
import { voteTallies as t, votes as v } from "./schema";
export async function results(database: Database, a: Actor, id: string) {
	const [row] = await database
		.select({
			title: v.question,
			revision: v.revision,
			rules: v.rules,
			binding: v.binding,
			certifiedAt: v.certifiedAt,
			at: t.createdAt,
			result: t.result,
		})
		.from(t)
		.innerJoin(v, eq(v.id, t.contestId))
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
	const { title: q, result: r, rules } = row;
	const status = row.binding
		? row.certifiedAt
			? "Certified results"
			: "Preliminary count"
		: "Nonbinding poll";
	const bytes = await renderPdf({
		title: q.title,
		reference: `${status} · v${row.revision}`,
		issuedAt: row.certifiedAt ?? row.at,
		sections: [
			{ heading: "Recorded ballot", body: q.description },
			{
				heading: "Quorum",
				body: `${rules.electorate} · ${r.represented} represented of ${r.eligible} eligible · ${rules.quorum} required · ${r.quorum ? "Reached" : "Not reached"}`,
			},
			{
				heading: "Count",
				body: [
					`${r.voted} cast · ${r.abstentions} abstentions`,
					...r.totals.map((t) => `${t.name} · ${t.votes}`),
				].join("\n"),
			},
			{
				heading: "Outcome",
				body: [
					`Threshold ${describeThreshold(rules)} (${r.base})`,
					`Selected · ${r.winners.join(", ") || "None"}`,
					r.tie.length ? `Tie · ${r.tie.join(", ")} · ${rules.tie}` : "",
				]
					.filter(Boolean)
					.join("\n"),
			},
		],
	});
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
			z.uuid().parse(new URL(request.url).searchParams.get("id")),
		);
		if (response) return response;
	} catch {}
	return new Response(null, {
		status: 404,
		headers: { "Cache-Control": "private, no-store" },
	});
}
