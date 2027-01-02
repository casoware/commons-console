import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { fileDelivery } from "@formless63/file-delivery";
import { and, desc, eq, isNull, notInArray, sql } from "drizzle-orm";
import { association, user } from "#/db/schema";
import { type Actor, can, under } from "#/features/access/access.server";
import { zonedFormat } from "#/features/access/time";
import { zoneOf } from "#/features/properties/access.server";
import {
	recordOf,
	referenceFor,
} from "#/features/references/references.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { PublicError } from "#/lib/public-error";
import { recordedAddress } from "../properties/address";
import { publications as p } from "../site/schema";
import type { Database } from "../site/site.server";
import { closingSteps, reporters } from "./closing";
import { type Closing, closingsFor } from "./closings.server";
import { feeState, mayApprove } from "./fees.server";
import {
	type Alert,
	alertReviewers,
	notify,
	type Queue,
} from "./notice.server";
import { delivered } from "./processing.server";
import { followup, type ReviewChange, reviewInput } from "./review-input";
import { recipients, resolveRoute, routeOf } from "./routing.server";
import {
	type Answer,
	formEvents as events,
	submissionFiles as files,
	submissions as s,
} from "./schema";
import {
	link,
	personal,
	recorded,
	reviewer,
	submissionTitle,
	visible,
} from "./visibility.server";

// Answers given before homes were named by address start with the lot ID.
const answerText = (answer?: Answer) =>
	(answer?.propertyId ? recordedAddress(answer.value) : answer?.value) || "";
const assigned = (actor: Actor) => can(actor, "forms.assign");
const closed = sql`${s.status} in ('approved','denied')`;

// A closing that the board recorded, for its PDF.
function recordedText(closing: Closing | null) {
	const { details } = closing ?? {};
	const lines = [
		["Home", closing?.home],
		["Expected closing", closing?.day],
		["Closed on", closing?.closedOn],
		[
			"Reported by",
			[
				details?.reporter && reporters[details.reporter],
				details?.contact,
				details?.email,
				details?.phone,
			]
				.filter(Boolean)
				.join("\n"),
		],
		["Buyers", details?.buyers],
		["Notes", details?.notes],
	] as const;
	return lines.flatMap(([heading, body]) => (body ? [{ heading, body }] : []));
}
function requireValue(ok: unknown): asserts ok {
	if (!ok) throw new PublicError("Request unavailable");
}
export function createReview(
	db: Database,
	queue: Queue = notify,
	storage = createPrivateFiles(["forms"]),
	alert: Alert = alertReviewers,
) {
	async function list(actor: Actor) {
		const closings = new Map(
			(await closingsFor(db, actor)).map((row) => [row.id, row]),
		);
		const rows = await db
			.select({
				id: s.id,
				title: submissionTitle,
				// The home it is about and who sent it, for those who may open it.
				home: sql<
					string | null
				>`case when ${visible(actor)} then (select home.street_address from jsonb_array_elements(${s.answers}) answer
   join property home on home.id::text=answer->>'propertyId' limit 1) end`,
				sender: sql<
					string | null
				>`case when ${visible(actor)} then coalesce((select ${user.name} from ${user} where ${user.id}=${s.userId}),${s.receiptEmail}) end`,
				status: s.status,
				version: s.version,
				createdAt: s.createdAt,
				dueOn: s.dueOn,
				mine: sql<boolean>`coalesce(${personal(actor)},false)`,
				canRead: sql<boolean>`coalesce(${visible(actor)},false)`,
				canAssign: assigned(actor),
				hasReviewer: sql<boolean>`(${routeOf(s)}<>'')`,
				route: sql<
					string | null
				>`case when ${assigned(actor)} then ${routeOf(s)} end`,
				// Several people can open it, so one of them says who deals with it.
				canTake: sql<boolean>`coalesce(${reviewer(actor)} and ${s.reviewerId} is null and not (${closed}),false)`,
				handler: sql<{
					id: string;
					name: string;
				} | null>`case when ${s.handlerId} is not null and (${reviewer(actor)} or ${assigned(actor)}) then
   jsonb_build_object('id',${s.handlerId},'name',(select ${user.name} from ${user} where ${user.id}=${s.handlerId})) end`,
				delivery: sql<
					string | null
				>`case when ${reviewer(actor)} or ${assigned(actor)} then
   (select state from form_notice n where n.submission_id=${s.id} order by n.created_at desc limit 1) end`,
			})
			.from(s)
			.where(sql`(${visible(actor)} or ${assigned(actor)})`)
			.orderBy(desc(s.createdAt));
		return rows.map((row) => ({
			...row,
			closing: closings.get(row.id) ?? null,
		}));
	}
	async function detail(actor: Actor, id: string, exporting = false) {
		const access = exporting
			? sql`(${reviewer(actor)} and ${can(actor, "forms.export")})`
			: visible(actor);
		const read = and(eq(s.id, id), access);
		const [row] = await db
			.select({
				id: s.id,
				status: s.status,
				version: s.version,
				createdAt: s.createdAt,
				dueOn: s.dueOn,
				title: submissionTitle,
				recorded,
				// Whether anybody gets what is written to the other party.
				reachable: sql<boolean>`(${s.receiptEmail} is not null)`,
				body: p.body,
				revision: p.revision,
				fields: p.fields,
				fee: p.fee,
				template: sql<
					string | null
				>`case when ${recorded} then 'closing' else ${p.template} end`,
				settlement: feeState,
				mayApprove: mayApprove,
				answers: s.answers,
				reviewer: sql<boolean>`coalesce(${reviewer(actor)},false)`,
				decide: sql<boolean>`coalesce(${reviewer(actor)} and ${can(actor, "forms.decide")} and ${s.userId} is distinct from ${actor.userId},false)`,
				reply: sql<boolean>`coalesce(${personal(actor)} and ${s.status}='requested',false)`,
				canExport: sql<boolean>`coalesce(${reviewer(actor)} and ${can(actor, "forms.export")},false)`,
			})
			.from(s)
			.leftJoin(p, eq(p.id, s.revisionId))
			.where(read);
		requireValue(row);
		const [closing] =
			row.template === "closing" ? await closingsFor(db, actor, id) : [];
		const attachments = await db
			.select({
				id: files.id,
				name: files.name,
				field: files.field,
				byteCount: files.byteCount,
				sha256: files.sha256,
			})
			.from(files)
			.innerJoin(s, eq(s.id, files.submissionId))
			.where(read);
		const history = await db
			.select({
				id: events.id,
				kind: events.kind,
				createdAt: events.createdAt,
				message: events.message,
			})
			.from(events)
			.innerJoin(s, eq(s.id, events.submissionId))
			.where(
				and(
					read,
					sql`${events.kind} not in ('assign','resend','take','release')`,
					// What the board notes about a closing is not for its sender.
					row.reviewer ? undefined : notInArray(events.kind, [...closingSteps]),
				),
			)
			.orderBy(events.createdAt);
		// The questions of the form were never asked for a closing that the board
		// recorded. Only its fee counts for one.
		const answered = (row.fields ?? []).filter(
			(field) =>
				!row.recorded || row.answers.some((one) => one.field === field.id),
		);
		return {
			...row,
			body: row.recorded ? "" : (row.body ?? ""),
			fields: answered,
			closing: closing ?? null,
			attachments,
			history,
			packet:
				!exporting && row.template === "closing"
					? await delivered(db, sql`(${personal(actor)} and ${s.id}=${id})`)
					: null,
		};
	}
	async function external(raw: unknown) {
		const { token, message } = followup.parse(raw);
		const [row] = await db
			.select({
				id: s.id,
				version: s.version,
				createdAt: s.createdAt,
				status: s.status,
				request: sql<
					string | null
				>`case when ${s.status}='requested' then (select message from form_event e where e.submission_id=form_submission.id and e.kind='request' order by e.created_at desc limit 1) end`,
			})
			.from(s)
			.where(link(token));
		requireValue(row);
		if (!message) return { ...row, packet: await delivered(db, link(token)) };
		await apply(
			null,
			{ action: "reply", id: row.id, version: row.version, message },
			token,
		);
		return { ...row, status: "answered" as const, request: null, packet: null };
	}
	async function apply(actor: Actor | null, input: unknown, token?: string) {
		const change = reviewInput.parse(input);
		if (change.action === "take" || change.action === "release") {
			requireValue(actor);
			return handle(actor, change);
		}
		if (actor && change.action !== "reply")
			actor = under(
				actor,
				change.action === "assign"
					? "forms.assign"
					: change.action === "approve" || change.action === "deny"
						? "forms.decide"
						: "forms.review",
			);
		await db.transaction(async (tx) => {
			const action = change.action;
			if (action === "approve" && actor)
				await tx
					.select({ id: association.singleton })
					.from(association)
					.where(can(actor, "forms.decide"))
					.for("update");
			const access = actor
				? action === "assign"
					? assigned(actor)
					: action === "reply"
						? personal(actor)
						: action === "approve" || action === "deny"
							? sql`(${reviewer(actor)} and ${can(actor, "forms.decide")} and ${s.userId} is distinct from ${actor.userId})`
							: reviewer(actor)
				: token && action === "reply"
					? link(token)
					: sql`false`;
			const condition = and(
				eq(s.id, change.id),
				eq(s.version, change.version),
				access,
				action === "approve" ? mayApprove : undefined,
				action === "resend" ? undefined : sql`not (${closed})`,
				action === "reply" ? eq(s.status, "requested") : undefined,
			);
			const [current] = await tx
				.select({
					id: s.id,
					status: s.status,
					email: s.receiptEmail,
					userId: s.userId,
					handlerId: s.handlerId,
					recorded,
				})
				.from(s)
				.where(condition)
				.for("update");
			requireValue(current);
			const route =
				change.action === "assign"
					? await resolveRoute(tx, actor as Actor, change.route, "forms.assign")
					: null;
			const routing =
				route && change.action === "assign"
					? { ...route, dueOn: change.dueOn || null }
					: {};
			// Whoever answers first has taken it. A new route starts over.
			const handling = route
				? { handlerId: null, handledAt: null }
				: actor &&
						!current.handlerId &&
						(action === "request" || action === "approve" || action === "deny")
					? { handlerId: actor.userId, handledAt: new Date() }
					: {};
			const status =
				action === "approve"
					? "approved"
					: action === "deny"
						? "denied"
						: action === "request"
							? "requested"
							: action === "reply"
								? "answered"
								: current.status;
			const [updated] = await tx
				.update(s)
				.set({ ...routing, ...handling, status, version: change.version + 1 })
				.where(condition)
				.returning({ version: s.version });
			requireValue(updated);
			await tx.insert(events).values({
				submissionId: change.id,
				userId: actor?.userId,
				officeId: actor?.officeId,
				kind: action,
				message: "message" in change ? change.message : "",
				...routing,
			});
			await appendAuditEvent(tx, {
				action: `submission.${action}`,
				actor: actor
					? createAuditActor("user", actor.userId)
					: createAuditActor("visitor"),
				subject: createAuditSubject("submission", change.id),
				metadata: {
					officeId: actor?.officeId ?? null,
					version: updated.version,
				},
			});
			if (route) {
				const told = (await recipients(tx, route, [], current.userId)).filter(
					(id) => id !== actor?.userId,
				);
				if (told.length) await alert(tx, change.id, told);
			}
			// Nobody asked the board for news of a closing that it recorded itself.
			if (current.email && !(current.recorded && action === "assign"))
				await queue(tx, change.id, updated.version);
		});
	}
	// Says who deals with it. Nobody gains or loses access, and the submitter is
	// told nothing, so the version and the private link that goes with it stay.
	async function handle(
		actor: Actor,
		change: Extract<ReviewChange, { action: "take" | "release" }>,
	) {
		const taking = change.action === "take";
		const officeId = under(actor, "forms.review").officeId;
		await db.transaction(async (tx) => {
			const [saved] = await tx
				.update(s)
				.set(
					taking
						? { handlerId: actor.userId, handledAt: new Date() }
						: { handlerId: null, handledAt: null },
				)
				.where(
					and(
						eq(s.id, change.id),
						reviewer(actor),
						isNull(s.reviewerId),
						sql`not (${closed})`,
						sql`${s.handlerId} is not distinct from nullif(${change.handler},'')`,
						taking
							? sql`${s.handlerId} is distinct from ${actor.userId}`
							: eq(s.handlerId, actor.userId),
					),
				)
				.returning({ id: s.id });
			if (!saved)
				throw new PublicError(
					"Somebody else changed this first. The list shows who handles it now.",
				);
			await tx.insert(events).values({
				submissionId: change.id,
				userId: actor.userId,
				officeId,
				kind: change.action,
				message: "",
			});
			await appendAuditEvent(tx, {
				action: `submission.${change.action}`,
				actor: createAuditActor("user", actor.userId),
				subject: createAuditSubject("submission", change.id),
				metadata: {
					officeId: officeId ?? null,
					...(taking && change.handler ? { from: change.handler } : {}),
				},
			});
		});
	}
	async function file(actor: Actor, request: Request) {
		const params = new URL(request.url).searchParams;
		const id = await recordOf(db, params.get("ref"), "REQ");
		const attachment = params.get("attachment");
		const exporting = params.get("format") === "json";
		const condition = and(
			eq(s.id, id),
			exporting
				? sql`(${reviewer(actor)} and ${can(actor, "forms.export")})`
				: visible(actor),
		);
		let name: string, contentType: string, bytes: Uint8Array;
		if (attachment) {
			const [item] = await db
				.select({
					name: files.name,
					contentType: files.contentType,
					storageKey: files.storageKey,
					sha256: files.sha256,
				})
				.from(files)
				.innerJoin(s, eq(s.id, files.submissionId))
				.where(
					and(condition, eq(files.id, await recordOf(db, attachment, "FILE"))),
				);
			requireValue(item);
			const object = await storage.getObject(item.storageKey, {
				signal: request.signal,
			});
			if (object.contentLength > 8 * 1024 * 1024) {
				object.body.destroy();
				throw new Error("Unavailable");
			}
			bytes = new Uint8Array(
				await new Response(
					Readable.toWeb(object.body) as ReadableStream,
				).arrayBuffer(),
			);
			requireValue(
				createHash("sha256").update(bytes).digest("hex") === item.sha256,
			);
			name = item.name;
			contentType = item.contentType;
		} else {
			const row = await detail(actor, id, exporting);
			const reference = await referenceFor(db, id);
			if (exporting) {
				name = `${reference}.json`;
				contentType = "application/json";
				bytes = new TextEncoder().encode(JSON.stringify(row, null, 2));
			} else {
				const { renderPdf } = await import("#/lib/pdf.server");
				const at = await zoneOf(db);
				name = `${reference}.pdf`;
				contentType = "application/pdf";
				bytes = await renderPdf(
					{
						title: row.title,
						reference: [
							reference,
							!row.recorded && `Version ${row.revision}`,
							row.status,
						]
							.filter(Boolean)
							.join(" · "),
						issuedAt: row.createdAt,
						sections: [
							...(row.recorded
								? recordedText(row.closing)
								: [{ heading: "Instructions", body: row.body }]),
							...row.fields.map((field) => ({
								heading: field.label,
								body: answerText(row.answers.find((a) => a.field === field.id)),
							})),
							...row.history.map((event) => ({
								heading: `${event.kind} · ${zonedFormat(at).format(event.createdAt)}`,
								body: event.message,
							})),
						],
					},
					at,
				);
			}
		}
		const [confirmed] = await db.select({ id: s.id }).from(s).where(condition);
		requireValue(confirmed);
		const delivery = fileDelivery({
			filename: name,
			contentType,
			download: true,
			inlineTypes: [],
		});
		return new Response(new Uint8Array(bytes), {
			headers: { ...delivery.headers, "Cache-Control": "private, no-store" },
		});
	}
	return { list, detail, apply, external, file };
}
