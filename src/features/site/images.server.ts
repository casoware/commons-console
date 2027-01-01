import { and, eq, isNotNull, sql } from "drizzle-orm";
import { association } from "#/db/schema";
import {
	type Actor,
	can,
	publicSiteEnabled,
	under,
} from "#/features/access/access.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { boundedBody } from "#/integrations/import-export/csv.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { imageLimit, imageSide } from "./pages";
import { visitorPage } from "./pages.server";
import { siteImages as images, siteRevisions } from "./schema";
import type { Database } from "./site.server";

// The browser draws every photo again as a plain JPEG before sending it. Take
// nothing else: a camera file can say where somebody lives.
export function plainJpeg(bytes: Buffer) {
	if (
		bytes.length > imageLimit ||
		bytes.length < 100 ||
		bytes.readUInt16BE(0) !== 0xffd8 ||
		bytes.readUInt16BE(bytes.length - 2) !== 0xffd9
	)
		return null;
	let size: { width: number; height: number } | null = null;
	for (let at = 2; at + 9 < bytes.length; ) {
		if (bytes[at] !== 0xff) return null;
		const marker = bytes[at + 1];
		const length = bytes.readUInt16BE(at + 2);
		// Camera data, editing history and comments.
		if (
			length < 2 ||
			marker === 0xfe ||
			(marker >= 0xe0 && marker <= 0xef && ![0xe0, 0xe2, 0xee].includes(marker))
		)
			return null;
		if (marker >= 0xc0 && marker <= 0xc2)
			size = {
				height: bytes.readUInt16BE(at + 5),
				width: bytes.readUInt16BE(at + 7),
			};
		if (marker === 0xda)
			return size &&
				size.width > 0 &&
				size.height > 0 &&
				size.width <= imageSide &&
				size.height <= imageSide
				? size
				: null;
		at += 2 + length;
	}
	return null;
}

const reply = (status: number) =>
	new Response(null, {
		status,
		headers: { "Cache-Control": "private, no-store" },
	});
export function createSiteImages(
	db: Database,
	files = createPrivateFiles(["site-image", "logo"] as const),
) {
	async function send(
		request: Request,
		key: string,
		type: string,
		tag: string,
	) {
		const headers = {
			// The browser asks again each time, so a photo taken off a page stops
			// being served at once.
			"Cache-Control": "private, no-cache",
			ETag: `"${tag}"`,
			"Content-Type": type,
			"Content-Disposition": "inline",
			"X-Content-Type-Options": "nosniff",
		};
		if (request.headers.get("If-None-Match") === headers.ETag)
			return new Response(null, { status: 304, headers });
		const { body } = await files.getObject(key, { signal: request.signal });
		const { bytes } = await boundedBody(
			body,
			imageLimit,
			AbortSignal.timeout(10000),
		);
		return new Response(new Uint8Array(bytes), { headers });
	}
	// A visitor gets a photo only while a live page shows it.
	async function read(actor: Actor | null, id: string, request: Request) {
		const shown = sql`exists(select 1 from ${siteRevisions} where ${visitorPage}
 and jsonb_path_exists(${siteRevisions.content},'$.** ? (@.kind == "photo" && @.id == $id)',jsonb_build_object('id',${id}::text)))`;
		const [row] = await db
			.select({ key: images.storageKey, tag: images.sha256 })
			.from(images)
			.where(
				and(
					eq(images.id, id),
					actor ? sql`(${can(actor, "site.publish")} or ${shown})` : shown,
				),
			);
		return row ? send(request, row.key, "image/jpeg", row.tag) : reply(404);
	}
	async function logo(request: Request) {
		const [row] = await db
			.select({ key: association.logoKey })
			.from(association)
			.where(
				and(
					publicSiteEnabled(),
					isNotNull(association.acceptedAt),
					isNotNull(association.logoKey),
				),
			);
		return row?.key ? send(request, row.key, "image/png", row.key) : reply(404);
	}
	async function add(actor: Actor, request: Request) {
		actor = under(actor, "site.publish");
		const name = (new URL(request.url).searchParams.get("name") ?? "")
			.replace(/[\p{Cc}\p{Cf}]/gu, "")
			.trim()
			.slice(0, 120);
		const allowed = can(actor, "site.publish");
		const [check] = await db
			.select({ allowed })
			.from(sql`(values(1)) as check_access`);
		if (!check.allowed) return reply(403);
		if (!request.body) return reply(400);
		const { bytes, hash } = await boundedBody(
			request.body as unknown as AsyncIterable<Uint8Array>,
			imageLimit,
			AbortSignal.timeout(60000),
		);
		const size = plainJpeg(bytes);
		if (!size) return reply(422);
		const storageKey = files.createKey("site-image");
		await files.putObject(storageKey, bytes);
		let committing = false;
		try {
			const row = await db.transaction(async (tx) => {
				const [again] = await tx
					.select({ allowed })
					.from(sql`(values(1)) as check_access`);
				if (!again.allowed) throw new Error("Access unavailable");
				const [row] = await tx
					.insert(images)
					.values({
						storageKey,
						name: name || "Photo",
						...size,
						byteCount: bytes.length,
						sha256: hash,
						createdBy: actor.userId,
					})
					.returning({ id: images.id, name: images.name });
				await appendAuditEvent(tx, {
					actor: createAuditActor("user", actor.userId),
					action: "site.image.add",
					subject: createAuditSubject("site-image", row.id),
					metadata: { officeId: actor.officeId ?? null },
				});
				committing = true;
				return row;
			});
			return Response.json(row, {
				headers: { "Cache-Control": "private, no-store" },
			});
		} catch (error) {
			if (!committing) await files.deleteObject(storageKey);
			throw error;
		}
	}
	return { read, logo, add };
}
