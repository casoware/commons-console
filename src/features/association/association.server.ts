import { Readable } from "node:stream";
import { fileDelivery } from "@formless63/file-delivery";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { db } from "#/db";
import { association as a, accessGrants, billingLogos } from "#/db/schema";
import { type Actor, can, verified } from "#/features/access/access.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { PublicError } from "#/lib/public-error";
import { defaultCommunicationText } from "../properties/communication";
import { communicationWording } from "../properties/communication.server";
import { mailName } from "../site/name.server";
import { logoLimit, type SettingsInput, toCents } from "./settings";

const nominee = (actor: Actor) =>
	and(verified(actor), eq(a.administratorId, actor.userId));
const admin = (actor: Actor) =>
	and(can(actor, "access.manage"), isNotNull(a.acceptedAt));

function audit(actor: Actor, action: string, revision: number) {
	return {
		actor: createAuditActor("user", actor.userId),
		action,
		subject: createAuditSubject("association", "settings"),
		metadata: {
			officeId: actor.officeId ?? null,
			role: "administrator",
			revision,
		},
	};
}

function logoBytes(encoded: string) {
	const bytes = Buffer.from(encoded, "base64");
	if (
		bytes.length > logoLimit ||
		bytes.length < 45 ||
		bytes.toString("hex", 0, 16) !== "89504e470d0a1a0a0000000d49484452" ||
		bytes.toString("hex", bytes.length - 8) !== "49454e44ae426082"
	)
		throw new PublicError("Invalid PNG");
	const width = bytes.readUInt32BE(16),
		height = bytes.readUInt32BE(20);
	if (!width || !height || width > 2048 || height > 2048)
		throw new PublicError("Invalid dimensions");
	return bytes;
}

export function createAssociation(
	database: typeof db,
	files = createPrivateFiles(["logo"] as const),
) {
	async function status(actor: Actor) {
		const [row] = await database
			.select({ accepted: a.acceptedAt })
			.from(a)
			.where(
				sql`(${nominee(actor)} and ${a.acceptedAt} is null) or ${admin(actor)}`,
			);
		return !row ? "none" : row.accepted ? "active" : "pending";
	}
	async function accept(actor: Actor) {
		return database.transaction(async (tx) => {
			const [row] = await tx
				.update(a)
				.set({ acceptedAt: sql`statement_timestamp()` })
				.where(and(nominee(actor), isNull(a.acceptedAt)))
				.returning({ revision: a.revision });
			if (!row) return false;
			await tx.insert(accessGrants).values({
				userId: actor.userId,
				role: "administrator",
				action: "access.manage",
			});
			await appendAuditEvent(
				tx,
				audit(actor, "association.accept", row.revision),
			);
			return true;
		});
	}
	async function read(actor: Actor) {
		const [row] = await database.select().from(a).where(admin(actor));
		if (!row) return null;
		const pad = (n: number) => String(n).padStart(2, "0");
		return {
			revision: row.revision,
			hasLogo: !!row.logoKey,
			legalName: row.legalName ?? "",
			displayName: row.displayName ?? "",
			timezone: row.timezone,
			contactAddress: row.contactAddress ?? "",
			contactEmail: row.contactEmail ?? "",
			remittanceAddress: row.remittanceAddress ?? "",
			officerDirectory: row.officerDirectory ?? "",
			noticeChannels: row.noticeChannels,
			communicationText: await communicationWording(database),
			issueDate: row.issueDate ?? "",
			dueDate: row.dueDate ?? "",
			assessment:
				row.assessmentCents === null
					? ""
					: Math.trunc(row.assessmentCents / 100) +
						"." +
						pad(row.assessmentCents % 100),
			fiscalEnd:
				row.fiscalEndMonth && row.fiscalEndDay
					? `${pad(row.fiscalEndMonth)}-${pad(row.fiscalEndDay)}`
					: "",
		};
	}
	async function save(actor: Actor, data: SettingsInput) {
		const {
			logo,
			assessment,
			issueDate,
			dueDate,
			fiscalEnd,
			revision,
			communicationText,
			...values
		} = data;
		const [month, day] = fiscalEnd.split("-").map(Number);
		const access = and(admin(actor), eq(a.revision, revision));
		const [before] = await database
			.select({ logo: a.logoKey })
			.from(a)
			.where(access);
		if (!before) return false;
		// Only wording of their own is kept, so that the name in the other follows.
		const usual = defaultCommunicationText(await mailName(database));
		const key =
			logo === "keep"
				? before.logo
				: logo === "remove"
					? null
					: files.createKey("logo");
		const fresh = key && key !== before.logo ? key : null;
		if (fresh) await files.putObject(fresh, logoBytes(logo));
		let committing = false;
		try {
			const updated = await database.transaction(async (tx) => {
				const [row] = await tx
					.update(a)
					.set({
						...values,
						communicationText:
							communicationText && communicationText !== usual
								? communicationText
								: null,
						revision: revision + 1,
						logoKey: key,
						issueDate: issueDate || null,
						dueDate: dueDate || null,
						fiscalEndMonth: month || null,
						fiscalEndDay: day || null,
						assessmentCents: assessment ? toCents(assessment) : null,
					})
					.where(access)
					.returning({ revision: a.revision });
				if (!row) return false;
				await appendAuditEvent(
					tx,
					audit(actor, "association.update", row.revision),
				);
				committing = true;
				return true;
			});
			if (updated && before.logo && before.logo !== key) {
				const prior = before.logo;
				const [unused] = await database
					.select({ id: a.singleton })
					.from(a)
					.where(
						and(
							admin(actor),
							sql`not exists(select 1 from ${billingLogos} where ${billingLogos.storageKey}=${prior})`,
						),
					);
				if (unused) await files.deleteObject(prior).catch(() => {});
			}
			return updated;
		} finally {
			if (fresh && !committing) await files.deleteObject(fresh);
		}
	}
	async function logo(actor: Actor) {
		const authorized = () =>
			database.select({ key: a.logoKey }).from(a).where(admin(actor));
		const [row] = await authorized();
		if (!row?.key) return null;
		const { body, contentLength } = await files.getObject(row.key);
		if (contentLength > logoLimit) {
			body.destroy();
			return null;
		}
		const bytes = await new Response(
			Readable.toWeb(body) as ReadableStream,
		).arrayBuffer();
		if ((await authorized())[0]?.key !== row.key) return null;
		const delivery = fileDelivery({
			contentType: "image/png",
			filename: "logo.png",
			download: false,
			inlineTypes: ["image/png"],
		});
		return new Response(bytes, {
			headers: { ...delivery.headers, "Cache-Control": "private, no-store" },
		});
	}
	return { status, accept, read, save, logo };
}
