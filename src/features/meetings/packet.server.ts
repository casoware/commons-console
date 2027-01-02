import { fileDelivery } from "@formless63/file-delivery";
import { z } from "zod";
import { db } from "#/db";
import { env } from "#/env";
import { type Actor, requireActor } from "#/features/access/access.server";
import { admit } from "#/features/protection/guard.server";
import {
	askedFor,
	referenceFor,
} from "#/features/references/references.server";
import { renderPdf } from "#/lib/pdf.server";
import type { Database } from "../properties/access.server";
import { resultLines } from "../voting/model";
import { calendar } from "./meetings.server";

const stamp = (d: Date) =>
	d
		.toISOString()
		.replace(/[-:]/g, "")
		.replace(/\.\d+Z$/, "Z");
const escapeCalendar = (text: string) =>
	text
		.replaceAll("\\", "\\\\")
		.replaceAll(",", "\\,")
		.replaceAll(";", "\\;")
		.replace(/\r\n|[\r\n]/g, "\\n");
// Fold by UTF-8 octets, preserving code points and the continuation space.
function fold(text: string) {
	let count = 0,
		line = "";
	for (const char of text) {
		const length = Buffer.byteLength(char);
		if (count + length > 75) {
			line += "\r\n ";
			count = 1;
		}
		line += char;
		count += length;
	}
	return line;
}
export async function packet(
	database: Database,
	a: Actor | null,
	id: string,
	format: "ics" | "pdf",
) {
	const [event] = await calendar(database, a, id);
	if (!event?.approvedAt) return null;
	const {
		title,
		startsAt,
		endsAt,
		location,
		remoteUrl,
		agenda,
		minutes,
		decisions,
		results,
		fileName,
		zone,
	} = event;
	const date = (d: Date) =>
		d.toLocaleString("en-US", { timeZone: zone, timeZoneName: "short" });
	const sections = [
		{
			heading: "Time and location",
			body: [date(startsAt), date(endsAt), location, remoteUrl]
				.filter(Boolean)
				.join("\n"),
		},
		{ heading: "Agenda", body: agenda },
	];
	if (fileName)
		sections.push({ heading: "Supporting document", body: fileName });
	if (minutes) sections.push({ heading: "Approved minutes", body: minutes });
	for (const decision of decisions)
		sections.push({
			heading: decision.title,
			body: `${decision.decision}\n${decision.rationale}`,
		});
	for (const result of results)
		sections.push({ heading: result.title, body: resultLines(result) });
	const bytes =
		format === "pdf"
			? await renderPdf(
					{
						title,
						issuedAt: event.approvedAt,
						reference: `Meeting · revision ${event.revision}`,
						sections,
					},
					zone,
				)
			: new TextEncoder().encode(
					[
						"BEGIN:VCALENDAR",
						"VERSION:2.0",
						"PRODID:-//Commons Console//Calendar//EN",
						"BEGIN:VEVENT",
						`UID:${await referenceFor(database, event.id)}@${new URL(env.APP_BASE_URL).hostname}`,
						`SEQUENCE:${event.revision}`,
						`DTSTAMP:${stamp(event.approvedAt)}`,
						`DTSTART:${stamp(startsAt)}`,
						`DTEND:${stamp(endsAt)}`,
						`SUMMARY:${escapeCalendar(title)}`,
						`LOCATION:${escapeCalendar(location)}`,
						"DESCRIPTION:" +
							escapeCalendar([remoteUrl, agenda].filter(Boolean).join("\n")),
						"END:VEVENT",
						"END:VCALENDAR",
						"",
					]
						.map(fold)
						.join("\r\n"),
				);
	const delivery = fileDelivery({
		filename: `meeting.${format}`,
		contentType: format === "ics" ? "text/calendar" : "application/pdf",
		download: true,
		inlineTypes: [],
	});
	return new Response(new Uint8Array(bytes), {
		headers: { ...delivery.headers, "Cache-Control": "private, no-store" },
	});
}
export async function download({ request }: { request: Request }) {
	const unavailable = new Response(null, {
		status: 404,
		headers: { "Cache-Control": "private, no-store" },
	});
	try {
		const url = new URL(request.url);
		const actor = await requireActor(request.headers).catch(() => null);
		if (!actor) {
			const limited = await admit(db, "download", request);
			if (limited) return limited;
		}
		return (
			(await packet(
				db,
				actor,
				await askedFor(db, request, "MTG"),
				z.enum(["ics", "pdf"]).parse(url.searchParams.get("format")),
			)) ?? unavailable
		);
	} catch {
		return unavailable;
	}
}
