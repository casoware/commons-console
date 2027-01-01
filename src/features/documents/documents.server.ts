import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { bareContentType, fileDelivery } from "@formless63/file-delivery";
import { and, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod";
import { documents, documentVersions } from "#/db/schema";
import {
	can,
	type Actor as DocumentActor,
	under,
} from "#/features/access/access.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { PublicError } from "#/lib/public-error";
import { addingEvidence, canAddEvidence } from "./evidence.server";
import { details, evidenceKinds, type LibraryInput, ownerInput } from "./input";
import {
	canKeep,
	documentOptions,
	editable,
	holdRight,
	libraryVersion,
	listKeepers,
	listLibrary,
	listOpenReleases,
	openEvidence,
	reassign,
	release,
	visibleVersion,
} from "./publications.server";

export type { DocumentActor };

type Database = NodePgDatabase<typeof import("#/db/schema")>;
const maxBytes = 16 * 1024 * 1024;
const sha256 = (bytes: Uint8Array) =>
	createHash("sha256").update(bytes).digest("hex");
const headers = { "Cache-Control": "private, no-store" };
class DocumentError extends PublicError {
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
		const owner = request.headers.get("X-Owning-Office");
		const wanted = request.headers.get("X-Evidence");
		const evidence = evidenceKinds.find((kind) => kind === wanted) ?? null;
		if (wanted !== null && (!evidence || target || owner !== null))
			throw new DocumentError(400);
		// Evidence needs the right to add it to such a record, and no library right.
		const right = evidence
			? canAddEvidence(actor, evidence)
			: can(actor, "documents.correct");
		const chosen = ownerInput.safeParse(owner);
		if (owner !== null && (target || !chosen.success))
			throw new DocumentError(400);
		// Without a choice, the office that uploads a document keeps it.
		const officeId = evidence
			? null
			: owner !== null && chosen.success
				? chosen.data
				: (under(actor, "documents.correct").officeId ?? null);
		let acting = evidence
			? addingEvidence(actor, evidence)
			: under(actor, "documents.correct", undefined, officeId);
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
		// Refuse before reading the body. The transaction checks again, because an
		// upload may outlive a session, a term or a grant.
		if (target) {
			const [allowed] = await db
				.select({ officeId: documents.officeId })
				.from(documents)
				.where(and(eq(documents.id, target), editable(actor)));
			if (!allowed) throw new DocumentError(404);
			acting = under(actor, "documents.correct", undefined, allowed.officeId);
		} else {
			const [allowed] = await db
				.select({ ok: sql<boolean>`${right}` })
				.from(sql`(values(1)) as scope`);
			if (!allowed?.ok) throw new DocumentError(403);
		}
		if (owner !== null && officeId && !(await canKeep(db, officeId)))
			throw new DocumentError(400);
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
					const held = await holdRight(tx, actor, "documents.correct");
					const [updated] = await tx
						.update(documents)
						.set({
							currentVersion: sql`${documents.currentVersion}+1`,
							updatedAt: sql`clock_timestamp()`,
						})
						.where(and(eq(documents.id, id), editable(actor)))
						.returning({ version: documents.currentVersion });
					if (!held || !updated) throw new DocumentError(404);
					version = updated.version;
				} else {
					const [allowed] = await tx
						.select({ ok: sql<boolean>`${right}` })
						.from(sql`(values(1)) as scope`);
					if (
						!allowed?.ok ||
						(!evidence && !(await holdRight(tx, actor, "documents.correct")))
					)
						throw new DocumentError(403);
					if (owner !== null && officeId && !(await canKeep(tx, officeId)))
						throw new DocumentError(400);
					await tx.insert(documents).values({
						id,
						createdBy: actor.userId,
						currentVersion: version,
						officeId,
						evidence,
					});
				}
				const versionId = randomUUID();
				await tx.insert(documentVersions).values({
					id: versionId,
					...metadata,
					documentId: id,
					version,
					createdBy: actor.userId,
					officeId: acting.officeId ?? null,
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
		// The kind never leaves the server. It only picks the rule to check.
		const [file] = await db
			.select({ evidence: documents.evidence })
			.from(documentVersions)
			.innerJoin(documents, eq(documents.id, documentVersions.documentId))
			.where(eq(documentVersions.id, id));
		const readable = file?.evidence
			? visibleVersion(actor, file.evidence)
			: libraryVersion(actor);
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
				.where(and(eq(documentVersions.id, id), readable));
		const [version] = await authorized();
		if (!version) throw new DocumentError(actor ? 404 : 401);
		const { body } = await files.getObject(version.key, { signal });
		const bytes = await readBytes(body, signal, maxBytes);
		if (version.byteCount !== bytes.length || version.sha256 !== sha256(bytes))
			throw new DocumentError(503);
		const [currentVersion] = await authorized();
		if (!currentVersion || currentVersion.key !== version.key)
			throw new DocumentError(404);
		// Every look at a matter is on record, its papers included.
		if (actor && file?.evidence === "matter")
			await appendAuditEvent(db, {
				actor: createAuditActor("user", actor.userId),
				subject: createAuditSubject("document-version", id),
				action: "matter.download",
				metadata: { officeId: under(actor, "matters.view").officeId ?? null },
			});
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
		options: (actor: DocumentActor) => documentOptions(db, actor),
		openReleases: (actor: DocumentActor, raw: unknown) =>
			listOpenReleases(db, actor, raw),
		openEvidence: (actor: DocumentActor, raw: unknown) =>
			openEvidence(db, actor, raw),
		keepers: (actor: DocumentActor, raw: unknown) =>
			listKeepers(db, actor, raw),
		reassign: (actor: DocumentActor, raw: unknown) => reassign(db, actor, raw),
	};
}
