import {
	createHash,
	createHmac,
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
	under,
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
import { report } from "#/lib/fault.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { PublicError } from "#/lib/public-error";
import { network, refused } from "../protection/guard.server";
import { consume } from "../protection/limiter.server";
import { waitText } from "../protection/model";
import { doubtful } from "./abuse";
import { quote } from "./fee";
import {
	type Alert,
	alertReviewers,
	notify,
	type Queue,
} from "./notice.server";
import { quarantine } from "./quarantine.server";
import { recipients } from "./routing.server";
import {
	type Answer,
	formQuarantine,
	submissionFiles,
	submissions,
} from "./schema";

const maxBytes = 16 * 1024 * 1024;
// A form has at most 80 fields. Anything beyond that was not filled in here.
const maxParts = 100;
// Long enough to gather papers, too short to keep a stock of them.
const ticketHours = 2;
const ticket = z.strictObject({
	nonce: z.uuid(),
	revisionId: z.uuid(),
	created: z.int(),
});
type Ticket = z.infer<typeof ticket>;
// A ticket works only with the session, or the visitor's cookie, it was made for.
function sign(value: Ticket, actor: Actor | null, visitor: string | null) {
	return createHmac("sha256", env.BETTER_AUTH_SECRET)
		.update(
			JSON.stringify([
				"form-ticket",
				value,
				actor
					? ["member", actor.sessionId, actor.seats ? "every" : actor.officeId]
					: visitor,
			]),
		)
		.digest();
}
function issue(
	revisionId: string,
	actor: Actor | null,
	visitor: string | null,
	created: number,
) {
	const value = { nonce: randomUUID(), revisionId, created };
	return {
		payload: JSON.stringify(value),
		signature: sign(value, actor, visitor).toString("hex"),
		guest: !actor,
	};
}
class Invalid extends PublicError {
	constructor(
		message: string,
		readonly wait?: number,
	) {
		super(message);
	}
}
function ensure(
	ok: unknown,
	message = "This form is unavailable. Refresh before trying again.",
): asserts ok {
	if (!ok) throw new Invalid(message);
}
function verify(
	actor: Actor | null,
	visitor: string | null,
	form: FormData,
	now: number,
) {
	const raw = form.get("payload"),
		digest = form.get("signature");
	ensure(
		actor || visitor,
		"This form needs a cookie for this site. Allow it, then reload the page.",
	);
	ensure(
		typeof raw === "string" &&
			raw.length <= 512 &&
			typeof digest === "string" &&
			/^[a-f0-9]{64}$/.test(digest),
	);
	const value = ticket.parse(JSON.parse(raw));
	ensure(
		timingSafeEqual(sign(value, actor, visitor), Buffer.from(digest, "hex")),
	);
	ensure(now - value.created <= ticketHours * 60 * 60 * 1000);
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

async function read(
	db: Database,
	actor: Actor | null,
	id: string,
	visitor: string | null,
	now: number,
) {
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
	return {
		...row,
		homes: namedHomes(homes),
		...issue(id, actor, visitor, now),
	};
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
		// Only visitors are asked these. The first is the one nobody can see.
		...(actor ? [] : ["website", "receiptEmail"]),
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
		// Count the parts first. The parser would build an object for each of them.
		const boundary = /boundary="?([^";]+)/i.exec(type)?.[1];
		ensure(boundary);
		const bytes = Buffer.concat(chunks);
		let parts = 0;
		for (
			let at = bytes.indexOf(`--${boundary}`);
			at >= 0;
			at = bytes.indexOf(`--${boundary}`, at + boundary.length + 2)
		)
			ensure(
				++parts <= maxParts,
				"Some fields changed. Review the visible questions and try again.",
			);
		return await new Response(bytes, {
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
	now: () => number = Date.now,
) {
	// For visitors only. Nobody knows who they are, so the address they typed and
	// the form itself each have a limit.
	async function bound(request: Request, familyId: string, email: string) {
		for (const [rule, subject, message] of [
			["inbox", `receipt:${email}`, waitText],
			[
				"daily",
				`form:${familyId}`,
				() =>
					"This form cannot take more submissions today. Try again tomorrow, or contact the association.",
			],
		] as const) {
			const result = await consume(db, rule, subject);
			if (result.allowed) continue;
			await refused(db, rule, network(request), result);
			throw new Invalid(message(result.wait), result.wait);
		}
	}
	async function submit(
		actor: Actor | null,
		request: Request,
		visitor: string | null = null,
	) {
		const keys: string[] = [];
		let committing = false;
		try {
			const form = await multipart(request);
			const { nonce, revisionId, created } = verify(
				actor,
				visitor,
				form,
				now(),
			);
			const [revision] = await db
				.select({ fields: p.fields, familyId: p.familyId })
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
			const typed = form.get("receiptEmail");
			if (!actor) {
				ensure(
					typeof typed === "string" &&
						z.email().max(254).safeParse(typed).success,
					"Provide a valid receipt email.",
				);
				await bound(request, revision.familyId, typed);
			}
			const reasons = actor
				? []
				: doubtful({
						trap: !!form.get("website"),
						seconds: (now() - created) / 1000,
						answers,
					});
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
						route: {
							reviewerId: p.reviewerId,
							mailboxId: p.mailboxId,
							routeOfficeId: p.routeOfficeId,
							routeEveryone: p.routeEveryone,
						},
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
				if (!actor) {
					const [waiting] = await tx
						.select({
							id: formQuarantine.id,
							createdAt: formQuarantine.createdAt,
						})
						.from(formQuarantine)
						.where(
							and(
								eq(formQuarantine.nonce, nonce),
								eq(formQuarantine.revisionId, revisionId),
							),
						);
					if (waiting) return waiting;
				}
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
					: typed;
				ensure(
					z.email().max(254).safeParse(receiptEmail).success &&
						typeof receiptEmail === "string",
					"Provide a valid receipt email.",
				);
				if (reasons.length) {
					const held = await quarantine(tx, {
						familyId: revision.familyId,
						row: { nonce, revisionId, answers, receiptEmail, reasons },
						files: attachments,
					});
					ensure(held);
					committing = true;
					return held;
				}
				const originOfficeId = actor
					? under(actor, "forms.submit").officeId
					: undefined;
				const [saved] = await tx
					.insert(submissions)
					.values({
						revisionId,
						nonce,
						answers,
						userId: actor?.userId,
						originOfficeId,
						receiptEmail,
						...current.route,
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
					metadata: { officeId: originOfficeId ?? null, revisionId },
				});
				await queue(tx, saved.id, 1);
				const told = await recipients(
					tx,
					current.route,
					current.notify,
					actor?.userId,
				);
				if (told.length) await alert(tx, saved.id, told);
				committing = true;
				return saved;
			});
			return { ok: true as const, receipt };
		} catch (error) {
			// Strangers read this, so only what this file wrote for them goes out.
			report(error, "submit form");
			return {
				ok: false as const,
				message:
					error instanceof Invalid
						? error.message
						: "Unable to confirm submission. Review the form and try again.",
				wait: error instanceof Invalid ? error.wait : undefined,
			};
		} finally {
			if (!committing)
				await Promise.allSettled(keys.map((key) => files.deleteObject(key)));
		}
	}
	return {
		submit,
		open: (actor: Actor | null, id: string, visitor: string | null = null) =>
			read(db, actor, id, visitor, now()),
	};
}
