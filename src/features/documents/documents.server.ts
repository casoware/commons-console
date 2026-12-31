import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { bareContentType, fileDelivery } from "@formless63/file-delivery";
import { and, eq, exists, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod";
import {
	documentAccess,
	documents,
	documentVersions,
	session,
} from "#/db/schema";
import {
	type Actor as DocumentActor,
	verified,
} from "#/features/access/access.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { details, type LibraryInput } from "./input";
import { listLibrary, release, visibleVersion } from "./publications.server";

export type { DocumentActor };

type Database = NodePgDatabase<typeof import("#/db/schema")>;
const maxBytes = 16 * 1024 * 1024;
const sha256 = (bytes: Uint8Array) =>
	createHash("sha256").update(bytes).digest("hex");
const headers = { "Cache-Control": "private, no-store" };
class DocumentError extends Error {
	constructor(readonly status: number) {
		super("Document unavailable");
	}
}

function filename(value: string | null) {
	try {
		const name = decodeURIComponent(value ?? "")
			.trim()
			.normalize("NFC");
		if (
			name &&
			name !== "." &&
			name !== ".." &&
			Buffer.byteLength(name) <= 255 &&
			!/[\\/\p{Cc}\p{Cf}]/u.test(name)
		)
			return name;
	} catch {
		// Never include a client-supplied filename in an error.
	}
	throw new DocumentError(400);
}

async function readBytes(body: Readable, signal: AbortSignal, limit: number) {
	const parts: Buffer[] = [];
	let size = 0;
	const abort = () => body.destroy();
	signal.addEventListener("abort", abort, { once: true });
	try {
		signal.throwIfAborted();
		for await (const part of body) {
			signal.throwIfAborted();
			size += part.length;
			if (size > limit) throw new DocumentError(413);
			parts.push(part);
		}
		signal.throwIfAborted();
		if (!size) throw new DocumentError(400);
		return Buffer.concat(parts, size);
	} finally {
		signal.removeEventListener("abort", abort);
		body.destroy();
	}
}

export function createDocuments(
	db: Database,
	files = createPrivateFiles(["documents"]),
) {
	// Recheck the exact session and grant in SQL even after the HTTP session
	// check. Uploads may outlive a session or a document permission.
	const current = (actor: DocumentActor) =>
		db
			.select({ id: session.id })
			.from(session)
			.where(and(eq(session.id, actor.sessionId), verified(actor)));
	const visible = (actor: DocumentActor) =>
		and(eq(documentAccess.userId, actor.userId), exists(current(actor)));
	const writable = (actor: DocumentActor, id: string) =>
		and(
			visible(actor),
			eq(documentAccess.documentId, id),
			eq(documentAccess.canAppend, true),
		);

	function list(
		actor: DocumentActor | null,
		input: LibraryInput,
		exporting = false,
	) {
		return listLibrary(db, actor, input, exporting);
	}
	async function upload(
		actor: DocumentActor,
		request: Request,
		signal: AbortSignal,
	) {
		const target = request.headers.get("X-Document-Id");
		if (target !== null && !z.uuid().safeParse(target).success)
			throw new DocumentError(400);
		let metadata: z.output<typeof details> | undefined;
		const raw = request.headers.get("X-File-Details");
		if (raw !== null) {
			try {
				metadata = details.parse(JSON.parse(decodeURIComponent(raw)));
			} catch {
				throw new DocumentError(400);
			}
		}
		const name = filename(request.headers.get("X-File-Name"));
		const contentType =
			bareContentType(request.headers.get("Content-Type")) ??
			"application/octet-stream";
		if (!request.body || contentType.length > 255) throw new DocumentError(400);
		if (Number(request.headers.get("Content-Length")) > maxBytes)
			throw new DocumentError(413);
		const [allowed] = target
			? await db
					.select({ id: documentAccess.documentId })
					.from(documentAccess)
					.where(writable(actor, target))
			: await current(actor);
		if (!allowed) throw new DocumentError(404);
		const source = Readable.fromWeb(
			request.body as Parameters<typeof Readable.fromWeb>[0],
		);
		const bytes = await readBytes(source, signal, maxBytes);
		const storageKey = files.createKey("documents");
		const digest = sha256(bytes);
		await files.putObject(storageKey, bytes, { signal });
		// Publish only complete bytes. After a commit attempt the outcome can be
		// ambiguous, so cleanup is safe only before the transaction callback returns.
		let readyToCommit = false;
		try {
			const result = await db.transaction(async (tx) => {
				signal.throwIfAborted();
				const id = target ?? randomUUID();
				let version = 1;
				if (target) {
					const [grant] = await tx
						.select({ id: documentAccess.documentId })
						.from(documentAccess)
						.where(writable(actor, id))
						.for("update");
					if (!grant) throw new DocumentError(404);
					const [updated] = await tx
						.update(documents)
						.set({
							currentVersion: sql`${documents.currentVersion}+1`,
							updatedAt: sql`clock_timestamp()`,
						})
						.where(eq(documents.id, id))
						.returning({ version: documents.currentVersion });
					version = updated.version;
				} else {
					const [active] = await tx
						.select({ id: session.id })
						.from(session)
						.where(and(eq(session.id, actor.sessionId), exists(current(actor))))
						.for("share");
					if (!active) throw new DocumentError(404);
					await tx
						.insert(documents)
						.values({ id, createdBy: actor.userId, currentVersion: version });
					await tx
						.insert(documentAccess)
						.values({ documentId: id, userId: actor.userId, canAppend: true });
				}
				const versionId = randomUUID();
				await tx.insert(documentVersions).values({
					id: versionId,
					...metadata,
					documentId: id,
					version,
					createdBy: actor.userId,
					storageKey,
					name,
					contentType,
					byteCount: bytes.length,
					sha256: digest,
				});
				signal.throwIfAborted();
				readyToCommit = true;
				return { documentId: id, versionId, version };
			});
			return Response.json(result, { status: 201, headers });
		} catch (error) {
			if (!readyToCommit) await files.deleteObject(storageKey);
			throw error;
		}
	}

	async function download(
		actor: DocumentActor | null,
		request: Request,
		signal: AbortSignal,
	) {
		const id = new URL(request.url).searchParams.get("version");
		if (!id || !z.uuid().safeParse(id).success) throw new DocumentError(400);
		const authorized = () =>
			db
				.select({
					key: documentVersions.storageKey,
					sha256: documentVersions.sha256,
					byteCount: documentVersions.byteCount,
					contentType: documentVersions.contentType,
					name: documentVersions.name,
				})
				.from(documentVersions)
				.where(and(eq(documentVersions.id, id), visibleVersion(actor)));
		const [version] = await authorized();
		if (!version) throw new DocumentError(actor ? 404 : 401);
		const { body } = await files.getObject(version.key, { signal });
		const bytes = await readBytes(body, signal, maxBytes);
		if (version.byteCount !== bytes.length || version.sha256 !== sha256(bytes))
			throw new DocumentError(503);
		const [currentVersion] = await authorized();
		if (!currentVersion || currentVersion.key !== version.key)
			throw new DocumentError(404);
		const delivery = fileDelivery({
			contentType: version.contentType,
			filename: version.name,
			download: true,
			inlineTypes: [],
		});
		return new Response(bytes, {
			headers: {
				...headers,
				...delivery.headers,
				"Content-Length": String(bytes.length),
			},
		});
	}

	async function handle(actor: DocumentActor | null, request: Request) {
		const signal = AbortSignal.any([
			request.signal,
			AbortSignal.timeout(60_000),
		]);
		try {
			if (request.method === "POST" && !actor) throw new DocumentError(401);
			return request.method === "POST" && actor
				? await upload(actor, request, signal)
				: await download(actor, request, signal);
		} catch (error) {
			return new Response(null, {
				status: error instanceof DocumentError ? error.status : 503,
				headers,
			});
		}
	}
	return {
		list,
		handle,
		release: (actor: DocumentActor, raw: unknown) => release(db, actor, raw),
	};
}
