import { fileDelivery } from "@formless63/file-delivery";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "#/db";
import { association } from "#/db/schema";
import { type Actor, requireActor } from "#/features/access/access.server";
import { can } from "#/features/access/access-sql.server";
import {
	type Database,
	postalAddress,
	zoneOf,
} from "#/features/properties/access.server";
import { people } from "#/features/properties/schema";
import {
	askedFor,
	referenceFor,
} from "#/features/references/references.server";
import { renderPdfPack } from "#/lib/pdf.server";
import { readName } from "../site/name.server";
import { mailingFile, previewMailing } from "./mailings.server";
import { live, target } from "./notices.server";
import { noticeDeliveries as d, notices as n } from "./schema";

/** A letter for everybody who is still to get this announcement by post. */
export async function mailing(database: Database, a: Actor, id: string) {
	const letters = await database
		.select({
			to: people.name,
			address: postalAddress(),
			title: n.title,
			body: n.body,
			releasedAt: n.approvedAt,
		})
		.from(d)
		.innerJoin(n, eq(n.id, d.noticeId))
		.innerJoin(
			people,
			and(eq(people.id, d.personId), eq(people.revision, d.revision)),
		)
		.where(
			and(
				eq(n.id, id),
				eq(d.status, "postal"),
				isNull(d.propertyId),
				can(a, "announcements.send"),
				can(a, "properties.view"),
				live,
				target,
			),
		)
		.orderBy(asc(people.name), asc(d.id));
	if (!letters.length) return null;
	const [from] = await database
		.select({ address: association.contactAddress })
		.from(association);
	const name = await readName(database);
	return renderPdfPack(
		letters.map(({ to, address, title, body, releasedAt }) => ({
			title: name || "Notice",
			reference: from?.address ?? "",
			issuedAt: releasedAt ?? new Date(),
			sections: [
				{ heading: "To", body: `${to}\n${address}` },
				{ heading: title, body },
			],
		})),
		await zoneOf(database),
	);
}
export async function download({ request }: { request: Request }) {
	const headers = { "Cache-Control": "private, no-store" };
	try {
		const actor = await requireActor(request.headers);
		const asked = new URL(request.url).searchParams;
		const show = (bytes: Uint8Array, filename: string) =>
			new Response(Buffer.from(bytes), {
				headers: {
					...headers,
					...fileDelivery({
						contentType: "application/pdf",
						filename,
						download: false,
					}).headers,
				},
			});
		const preview = asked.get("preview");
		if (preview === "meeting" || preview === "update")
			return show(
				await previewMailing(
					db,
					actor,
					preview,
					preview === "meeting"
						? await askedFor(db, request, "MTG")
						: undefined,
				),
				"preview.pdf",
			);
		const id = await askedFor(db, request, "NEWS");
		const which = asked.get("type");
		if (which === "pack" || which === "file") {
			const made = await mailingFile(db, actor, id, which);
			if (made) return show(made, `mailing-${await referenceFor(db, id)}.pdf`);
		}
		const bytes = which ? null : await mailing(db, actor, id);
		if (bytes)
			return new Response(Buffer.from(bytes), {
				headers: {
					...headers,
					...fileDelivery({
						contentType: "application/pdf",
						filename: `letters-${await referenceFor(db, id)}.pdf`,
					}).headers,
				},
			});
	} catch {
		// The answer is the same as for an announcement without letters.
	}
	return new Response(null, { status: 404, headers });
}
