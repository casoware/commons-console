import {
	createHash,
	createHmac,
	randomInt,
	randomUUID,
	timingSafeEqual,
} from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { accessGrants as grants, user } from "#/db/schema";
import { env } from "#/env";
import {
	type Actor,
	assigned,
	verified,
} from "#/features/access/access.server";
import { canViewHome } from "#/features/properties/access.server";
import { namedHomes, shortAddress } from "#/features/properties/address";
import { properties } from "#/features/properties/schema";
import { type Field, structural, visible } from "#/features/site/input";
import { publications as p } from "#/features/site/schema";
import { type Database, intake } from "#/features/site/site.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { quote } from "./fee";
import {
	type Alert,
	alertReviewers,
	notify,
	type Queue,
} from "./notice.server";
import { type Answer, submissionFiles, submissions } from "./schema";

const maxBytes = 16 * 1024 * 1024;
const ticket = z.strictObject({
	nonce: z.uuid(),
	revisionId: z.uuid(),
	created: z.int(),
	a: z.int().min(1).max(9),
	b: z.int().min(1).max(9),
});
function sign(value: z.infer<typeof ticket>, actor: Actor | null) {
	return createHmac("sha256", env.BETTER_AUTH_SECRET)
		.update(
			JSON.stringify(["form-intake", value, actor?.sessionId, actor?.officeId]),
		)
		.digest();
}
function challenge(revisionId: string, actor: Actor | null) {
	const value = ticket.parse({
		nonce: randomUUID(),
		revisionId,
		created: Date.now(),
		a: randomInt(1, 10),
		b: randomInt(1, 10),
	});
	return {
		payload: JSON.stringify(value),
		signature: sign(value, actor).toString("hex"),
		question: actor ? null : `What is ${value.a} plus ${value.b}?`,
	};
}
class Invalid extends Error {}
function ensure(
	ok: unknown,
	message = "This form is unavailable. Refresh before trying again.",
): asserts ok {
	if (!ok) throw new Invalid(message);
}
function verify(actor: Actor | null, form: FormData) {
	const raw = form.get("payload"),
		digest = form.get("signature");
	ensure(
		typeof raw === "string" &&
			raw.length <= 512 &&
			typeof digest === "string" &&
			/^[a-f0-9]{64}$/.test(digest),
	);
	const value = ticket.parse(JSON.parse(raw));
	ensure(timingSafeEqual(sign(value, actor), Buffer.from(digest, "hex")));
	ensure(
		Date.now() - value.created <= 2 * 60 * 60 * 1000 && !form.get("website"),
	);
	if (!actor)
		ensure(
			form.get("check") === String(value.a + value.b),
			"Check your answer to the addition question.",
		);
	return value;
}

function formHome(actor: Actor, revisionId: string) {
	return and(
		canViewHome(actor, properties.id),
		sql`exists(select 1 from ${p} where ${intake(actor, revisionId)}
and (${p.audience} not in ('owner','resident') or exists(select 1 from ${grants} where ${assigned(actor)}
 and ${grants.role}=${p.audience} and ${grants.action}='forms.submit' and ${grants.propertyId}=${properties.id}::text)))`,
	);
}

async function read(db: Database, actor: Actor | null, id: string) {
	const [row] = await db
		.select({
			id: p.id,
			title: p.title,
			body: p.body,
			revision: p.revision,
			fields: p.fields,
			fee: p.fee,
			endsAt: p.endsAt,
			audience: p.audience,
		})
		.from(p)
		.where(intake(actor, id));
	if (!row) return null;
	const homes =
		actor && row.fields.some((f) => f.type === "property")
			? await db
					.select({
						id: properties.id,
						lot: properties.lotId,
						street: properties.streetAddress,
					})
					.from(properties)
					.where(formHome(actor, id))
			: [];
	return { ...row, homes: namedHomes(homes), ...challenge(id, actor) };
}

function parseField(f: Field, value: string) {
	const message = `Check the response for “${f.label}”.`;
	ensure(
		!value.includes("\u0000") &&
			value.length <= (f.type === "paragraph" ? 8000 : 500),
		message,
	);
	if (f.required) ensure(value, message);
	if (!value) return;
	switch (f.type) {
		case "date":
			ensure(z.iso.date().safeParse(value).success, message);
			break;
		case "select":
			ensure(f.choices.includes(value), message);
			break;
		case "email":
			ensure(z.email().max(254).safeParse(value).success, message);
			break;
		case "number":
			ensure(/^-?\d{1,15}(?:\.\d{1,8})?$/.test(value), message);
			break;
		case "money":
			ensure(/^\d{1,12}(?:\.\d{1,2})?$/.test(value), message);
			break;
		case "checkbox":
		case "acknowledge":
			ensure(value === "Yes", message);
			break;
		case "signature":
			ensure(value.length <= 180, message);
			break;
	}
}

async function fileBytes(file: File) {
	const message = "Choose a valid PDF, JPEG or PNG file up to 8 MiB.";
	ensure(
		file.size > 0 &&
			file.size <= 8 * 1024 * 1024 &&
			Buffer.byteLength(file.name) <= 255 &&
			!/[\\/\p{Cc}\p{Cf}]/u.test(file.name),
		message,
	);
	const bytes = Buffer.from(await file.arrayBuffer());
	const type = bytes.subarray(0, 8).toString("hex");
	const pdf =
		/\.pdf$/i.test(file.name) &&
		file.type === "application/pdf" &&
		bytes.subarray(0, 5).toString() === "%PDF-" &&
		bytes.subarray(-1024).includes("%%EOF");
	const jpeg =
		/\.jpe?g$/i.test(file.name) &&
		file.type === "image/jpeg" &&
		type.startsWith("ffd8ff") &&
		bytes.subarray(-2).toString("hex") === "ffd9";
	const png =
		/\.png$/i.test(file.name) &&
		file.type === "image/png" &&
		type === "89504e470d0a1a0a" &&
		bytes.subarray(-8, -4).toString() === "IEND";
	ensure(pdf || jpeg || png, message);
	return bytes;
}

async function validate(
	db: Database,
	actor: Actor | null,
	revisionId: string,
	fields: Field[],
	form: FormData,
) {
	const answers: Answer[] = [];
	const uploads: {
		field: string;
		bytes: Buffer;
		name: string;
		contentType: string;
	}[] = [];
	const state = new Map<string, string>();
	const allowed = new Set([
		"payload",
		"signature",
		"website",
		"check",
		"receiptEmail",
	]);
	for (const f of fields) {
		if (!visible(f, state) || structural(f.type)) continue;
		allowed.add(f.id);
		const raw = form.get(f.id);
		if (f.type === "file") {
			if (
				raw === null ||
				(raw instanceof File && raw.size === 0 && !raw.name)
			) {
				ensure(!f.required, `Choose a file for “${f.label}”.`);
				continue;
			}
			ensure(raw instanceof File);
			const bytes = await fileBytes(raw);
			uploads.push({
				field: f.id,
				bytes,
				name: raw.name,
				contentType: raw.type,
			});
			answers.push({ field: f.id, value: raw.name });
			continue;
		}
		ensure(raw === null || typeof raw === "string");
		const value = raw?.trim() ?? "";
		parseField(f, value);
		const answer: Answer = { field: f.id, value };
		if (f.type === "money" && value) {
			const [units, minor = ""] = value.split(".");
			answer.amountMinor = Number(units) * 100 + Number(minor.padEnd(2, "0"));
		}
		if (f.type === "property" && value) {
			ensure(actor && z.uuid().safeParse(value).success);
			const [home] = await db
				.select({ street: properties.streetAddress })
				.from(properties)
				.where(and(eq(properties.id, value), formHome(actor, revisionId)));
			ensure(home);
			answer.propertyId = value;
			answer.value = shortAddress(home.street);
		}
		if (f.type === "checkbox" || f.type === "acknowledge")
			answer.value = value || "No";
		answers.push(answer);
		state.set(f.id, answer.value);
	}
	for (const key of form.keys())
		ensure(
			allowed.has(key) && form.getAll(key).length === 1,
			"Some fields changed. Review the visible questions and try again.",
		);
	return { answers, uploads };
}

// Bound the entire multipart envelope before invoking the platform parser.
async function multipart(request: Request) {
	const type = request.headers.get("content-type") ?? "";
	ensure(request.body && type.startsWith("multipart/form-data;"));
	const message = "The complete submission must be under 16 MiB.";
	ensure(Number(request.headers.get("Content-Length")) <= maxBytes, message);
	const reader = request.body.getReader();
	const chunks: Uint8Array<ArrayBuffer>[] = [];
	let total = 0;
	const signal = AbortSignal.any([request.signal, AbortSignal.timeout(60000)]);
	const cancel = () => void reader.cancel().catch(() => {});
	signal.addEventListener("abort", cancel, { once: true });
	try {
		while (true) {
			signal.throwIfAborted();
			const { value, done } = await reader.read();
			if (done) break;
			total += value.length;
			ensure(total <= maxBytes, message);
			chunks.push(new Uint8Array(value));
		}
		signal.throwIfAborted();
		return await new Response(new Blob(chunks), {
			headers: { "content-type": type },
		}).formData();
	} finally {
		signal.removeEventListener("abort", cancel);
		cancel();
	}
}
export function createIntake(
	db: Database,
	files = createPrivateFiles(["forms"]),
	queue: Queue = notify,
	alert: Alert = alertReviewers,
) {
	async function submit(actor: Actor | null, request: Request) {
		const keys: string[] = [];
		let committing = false;
		try {
			const form = await multipart(request);
			const { nonce, revisionId } = verify(actor, form);
			const [revision] = await db
				.select({ fields: p.fields })
				.from(p)
				.where(intake(actor, revisionId));
			ensure(revision);
			const { answers, uploads } = await validate(
				db,
				actor,
				revisionId,
				revision.fields,
				form,
			);
			const attachments: Omit<
				typeof submissionFiles.$inferInsert,
				"submissionId"
			>[] = [];
			for (const { bytes, ...file } of uploads) {
				const storageKey = files.createKey("forms");
				await files.putObject(storageKey, bytes, { signal: request.signal });
				keys.push(storageKey);
				attachments.push({
					...file,
					storageKey,
					byteCount: bytes.length,
					sha256: createHash("sha256").update(bytes).digest("hex"),
				});
			}
			const receipt = await db.transaction(async (tx) => {
				await tx.execute(
					sql`select pg_advisory_xact_lock(hashtextextended(${nonce},0))`,
				);
				const [current] = await tx
					.select({
						id: p.id,
						fee: p.fee,
						reviewerId: p.reviewerId,
						mailboxId: p.mailboxId,
						notify: p.notify,
					})
					.from(p)
					.where(
						and(intake(actor, revisionId), actor ? verified(actor) : undefined),
					)
					.for("share");
				ensure(current);
				ensure(
					!current.fee || quote(current.fee, answers),
					"The fee requires a positive whole quantity up to one million.",
				);
				const [existing] = await tx
					.select({ id: submissions.id, createdAt: submissions.createdAt })
					.from(submissions)
					.where(
						and(
							eq(submissions.nonce, nonce),
							eq(submissions.revisionId, revisionId),
							actor
								? eq(submissions.userId, actor.userId)
								: sql`${submissions.userId} is null`,
						),
					);
				if (existing) return existing;
				for (const answer of answers) {
					if (!answer.propertyId) continue;
					ensure(actor);
					const [home] = await tx
						.select({ street: properties.streetAddress })
						.from(properties)
						.where(
							and(
								eq(properties.id, answer.propertyId),
								formHome(actor, revisionId),
							),
						)
						.for("share");
					ensure(home && shortAddress(home.street) === answer.value);
				}
				const receiptEmail = actor
					? (
							await tx
								.select({ email: user.email })
								.from(user)
								.where(and(eq(user.id, actor.userId), verified(actor)))
						)[0]?.email
					: form.get("receiptEmail");
				ensure(
					z.email().max(254).safeParse(receiptEmail).success &&
						typeof receiptEmail === "string",
					"Provide a valid receipt email.",
				);
				const [saved] = await tx
					.insert(submissions)
					.values({
						revisionId,
						nonce,
						answers,
						userId: actor?.userId,
						originOfficeId: actor?.officeId,
						receiptEmail,
						reviewerId: current.reviewerId,
						mailboxId: current.mailboxId,
					})
					.returning({ id: submissions.id, createdAt: submissions.createdAt });
				if (attachments.length)
					await tx
						.insert(submissionFiles)
						.values(
							attachments.map((file) => ({ ...file, submissionId: saved.id })),
						);
				await appendAuditEvent(tx, {
					actor: actor
						? createAuditActor("user", actor.userId)
						: createAuditActor("visitor"),
					action: "form.submit",
					subject: createAuditSubject("submission", saved.id),
					metadata: { officeId: actor?.officeId ?? null, revisionId },
				});
				await queue(tx, saved.id, 1);
				if (current.notify.length) await alert(tx, saved.id, current.notify);
				committing = true;
				return saved;
			});
			return { ok: true as const, receipt };
		} catch (error) {
			return {
				ok: false as const,
				message:
					error instanceof Invalid
						? error.message
						: "Unable to confirm submission. Review the form and try again.",
			};
		} finally {
			if (!committing)
				await Promise.allSettled(keys.map((key) => files.deleteObject(key)));
		}
	}
	return {
		submit,
		open: (actor: Actor | null, id: string) => read(db, actor, id),
	};
}
