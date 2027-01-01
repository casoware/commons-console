import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { db } from "#/db";
import {
	accessGrants as grants,
	mailboxes,
	offices,
	officePresets as presets,
} from "#/db/schema";
import {
	appendAuditEvent,
	appendAuditEvents,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { ensure } from "../properties/access.server";
import type { Actor } from "./access.server";
import {
	actionError,
	type PresetChange,
	type PresetUse,
	presetError,
} from "./permissions";
import { liveGrants, lockRegister, manage, type Tx } from "./register.server";
import { heldUntil, open, type Span } from "./spans";

type Database = typeof db;
const changed = "This preset changed. Look at it again.";
export async function changePreset(
	database: Database,
	actor: Actor,
	input: PresetChange,
) {
	return database.transaction(async (tx) => {
		ensure(await lockRegister(tx, actor));
		const rights = manage(actor);
		if (input.kind !== "remove") {
			const issue = presetError(input.preset.actions);
			ensure(!issue, issue ?? undefined);
			const [same] = await tx
				.select({ id: presets.id })
				.from(presets)
				.where(
					and(
						rights,
						sql`lower(${presets.name})=lower(${input.preset.name})`,
						input.kind === "edit" ? sql`${presets.id}<>${input.id}` : undefined,
					),
				);
			ensure(!same, "Another preset has this name.");
		}
		const own = (id: string, revision: number) =>
			and(rights, eq(presets.id, id), eq(presets.revision, revision));
		const values = input.kind !== "remove" && {
			...input.preset,
			actions: [...new Set(input.preset.actions)].sort(),
		};
		const [row] =
			input.kind === "add" && values
				? await tx
						.insert(presets)
						.values(values)
						.returning({ id: presets.id, name: presets.name })
				: input.kind === "edit" && values
					? await tx
							.update(presets)
							.set({
								...values,
								revision: sql`${presets.revision}+1`,
								updatedAt: sql`statement_timestamp()`,
							})
							.where(own(input.id, input.revision))
							.returning({ id: presets.id, name: presets.name })
					: input.kind === "remove"
						? await tx
								.delete(presets)
								.where(own(input.id, input.revision))
								.returning({ id: presets.id, name: presets.name })
						: [];
		ensure(row, changed);
		await appendAuditEvent(tx, {
			action: `access.preset-${input.kind}`,
			actor: createAuditActor("user", actor.userId),
			subject: createAuditSubject("office-preset", row.id),
			metadata: {
				officeId: actor.officeId ?? null,
				name: row.name,
				...(values ? { actions: values.actions } : {}),
			},
		});
		return row.id;
	});
}

type Right = { action: string; mailboxId: string | null };
const key = (right: Right) => `${right.action} ${right.mailboxId ?? ""}`;

// What an application would do, from the rows as they are. Each right goes
// through the rule for a single grant, so a preset gives nothing that the
// administrator could not grant by hand.
async function plan(tx: Tx, actor: Actor, input: PresetUse) {
	const rights = manage(actor);
	const [preset] = await tx
		.select()
		.from(presets)
		.where(and(rights, eq(presets.id, input.presetId)));
	const [office] = await tx
		.select()
		.from(offices)
		.where(and(rights, eq(offices.id, input.officeId)));
	ensure(preset && office, changed);
	ensure(
		preset.kind === office.kind,
		preset.kind === "committee"
			? "This preset is for a committee."
			: "This preset is for an officer.",
	);
	const boxes = input.mailboxIds.length
		? await tx
				.select({ id: mailboxes.id })
				.from(mailboxes)
				.where(
					and(
						rights,
						inArray(mailboxes.id, input.mailboxIds),
						isNull(mailboxes.retiredAt),
					),
				)
				.orderBy(asc(mailboxes.id))
		: [];
	ensure(
		boxes.length === new Set(input.mailboxIds).size,
		"A mailbox is no longer in the list. Choose again.",
	);
	const { held, now } = await liveGrants(tx, rights, {
		role: office.kind,
		officeId: office.id,
	});
	const wanted: Span = {
		startsAt: input.startsAt ? new Date(input.startsAt) : now,
		endsAt: input.endsAt ? new Date(input.endsAt) : null,
	};
	ensure(
		!wanted.endsAt || (wanted.endsAt > wanted.startsAt && wanted.endsAt > now),
		"Choose an end after the start and after today.",
	);
	const mail = preset.actions.filter((a) => a.startsWith("mailbox."));
	const list = preset.actions.flatMap((action): Right[] =>
		mail.includes(action)
			? boxes.map((box) => ({ action, mailboxId: box.id }))
			: [{ action, mailboxId: null }],
	);
	for (const { action, mailboxId } of list) {
		const issue = actionError({
			kind: "grant",
			role: office.kind,
			action: action as Parameters<typeof actionError>[0]["action"],
			officeId: office.id,
			mailboxId: mailboxId ?? undefined,
		});
		ensure(!issue, `${preset.name} has a right this office cannot hold.`);
	}
	const at = wanted.startsAt > now ? wanted.startsAt : now;
	const rows = list.map((right) => {
		const own = held.filter((g) => !g.propertyId && key(g) === key(right));
		const until = heldUntil(own, at);
		return {
			...right,
			add: open(own, wanted, now),
			held: until !== undefined,
			until: until ?? null,
		};
	});
	const inPreset = new Set(list.map(key));
	const others = held
		.filter((g) => g.propertyId || !inPreset.has(key(g)))
		// Something that ends before the preset begins needs no end.
		.filter((g) => !input.replace || !g.endsAt || g.endsAt > at);
	const digest = createHash("sha256")
		.update(
			JSON.stringify([
				input,
				preset.revision,
				rows.map((row) => [
					key(row),
					row.until,
					// "Now" moves between the review and the application.
					row.add.map((span) => [
						span.startsAt.getTime() === now.getTime() ? null : span.startsAt,
						span.endsAt,
					]),
				]),
				others.map((g) => [g.id, g.endsAt]),
			]),
		)
		.digest("hex");
	return {
		preset,
		office,
		rows,
		others,
		// Mailbox rights that wait for somebody to choose a mailbox.
		unplaced: boxes.length ? [] : mail,
		wanted,
		now,
		digest,
	};
}
export async function previewPreset(
	database: Database,
	actor: Actor,
	input: PresetUse,
) {
	return database.transaction(async (tx) => {
		ensure(await lockRegister(tx, actor));
		const { preset, office, rows, others, unplaced, digest } = await plan(
			tx,
			actor,
			input,
		);
		return {
			preset: preset.name,
			office: office.title,
			rows,
			others,
			unplaced,
			digest,
		};
	});
}
// An audit event has room for this many rights.
const chunks = <T>(rows: readonly T[]) =>
	Array.from({ length: Math.ceil(rows.length / 80) }, (_, i) =>
		rows.slice(i * 80, (i + 1) * 80),
	);
export async function applyPreset(
	database: Database,
	actor: Actor,
	{ digest, ...input }: PresetUse & { digest: string },
) {
	return database.transaction(async (tx) => {
		ensure(await lockRegister(tx, actor));
		const now = await plan(tx, actor, input);
		ensure(
			now.digest === digest,
			"The office's rights or the preset changed. Review again.",
		);
		const added = now.rows.flatMap(({ action, mailboxId, add }) =>
			add.map((span) => ({
				role: now.office.kind,
				officeId: now.office.id,
				action,
				mailboxId,
				...span,
			})),
		);
		const ended = input.replace ? now.others : [];
		ensure(added.length || ended.length, "The office already holds all of it.");
		if (added.length) await tx.insert(grants).values(added);
		if (ended.length) {
			// A later start takes over from the rights of today on that day.
			const start = now.wanted.startsAt;
			await tx
				.update(grants)
				.set(
					start > now.now
						? {
								endsAt: sql`case when ${grants.startsAt}<${start} then ${start} else ${grants.endsAt} end`,
								revokedAt: sql`case when ${grants.startsAt}>=${start} then statement_timestamp() end`,
							}
						: { revokedAt: sql`statement_timestamp()` },
				)
				.where(
					and(
						manage(actor),
						inArray(
							grants.id,
							ended.map((g) => g.id),
						),
					),
				);
		}
		const events = [
			...chunks(added).map((rights) => ({ change: "added", rights })),
			...chunks(ended).map((rights) => ({ change: "ended", rights })),
		];
		await appendAuditEvents(
			tx,
			events.map(({ change, rights }) => ({
				action: "access.preset",
				actor: createAuditActor("user", actor.userId),
				subject: createAuditSubject("office", now.office.id),
				metadata: {
					officeId: actor.officeId ?? null,
					preset: now.preset.name,
					revision: now.preset.revision,
					from: now.wanted.startsAt.toISOString(),
					until: now.wanted.endsAt?.toISOString() ?? null,
					change,
					rights: rights.map((right) => key(right).trim()),
				},
			})),
		);
		return { added: added.length, ended: ended.length };
	});
}
