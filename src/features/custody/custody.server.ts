import { fileDelivery } from "@formless63/file-delivery";
import {
	and,
	desc,
	eq,
	getTableColumns,
	inArray,
	isNull,
	or,
	sql,
} from "drizzle-orm";
import {
	association,
	documentVersions,
	custodyHolds as holds,
	mailboxes,
	matters,
	offices,
	custodyPackages as packs,
	custodyPolicies as policies,
	user,
} from "#/db/schema";
import { referenceFor } from "#/features/references/references.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { boundedBody } from "#/integrations/import-export/csv.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { type Actor, can, under } from "../access/access-sql.server";
import type { LedgerTransaction as Tx } from "../accounting/setup.server";
import {
	libraryVersion,
	visibleVersion,
} from "../documents/publications.server";
import { readable } from "../matters/access.server";
import { check, type Database } from "../migration/files.server";
import { today } from "../properties/access.server";
import { allowedBoxes, bundle, rights, sizeLimit } from "./export.server";
import { type Change, labels, type Scope } from "./model";

const scopes = Object.keys(labels) as Scope[];
const manage = (a: Actor) => can(a, "custody.manage");
const author = (a: Actor) => ({
	actorId: a.userId,
	officeId: a.officeId ?? null,
});
function log(tx: Tx, a: Actor, action: string, id: string) {
	return appendAuditEvent(tx, {
		action: `custody.${action}`,
		actor: createAuditActor("user", a.userId),
		subject: createAuditSubject("custody", id),
		metadata: { officeId: a.officeId ?? null },
	});
}
const eligible = sql<boolean>`(
 ${packs.createdAt}+ (select p.days from custody_policy p where p.scope=${packs.scope} order by p.created_at desc,p.id desc limit 1)*interval '24 hours'<=statement_timestamp()
 and not exists(select 1 from custody_hold h where h.scope=${packs.scope} and h.released_at is null)
)`;
function permitted(a: Actor) {
	return or(
		...scopes.map((scope) =>
			and(
				eq(packs.scope, scope),
				scope === "mail" ? allowedBoxes(a) : rights(a, scope),
			),
		),
	);
}
// Every matter and file in the package is open to the person. Compares all
// packages with one list of each, because the access rules are costly to repeat.
const visible = (a: Actor) =>
	sql<boolean>`(${packs.id} not in (select held.id from ${packs} held cross join unnest(held.matters) as inside(id) where not ${readable(a, sql`inside.id`)})
 and ${packs.id} not in (select held.id from ${packs} held cross join unnest(held.versions) as v(id)
 left join (select ${documentVersions.id} from ${documentVersions} where ${visibleVersion(a)}) readable on readable.id=v.id
 where readable.id is null))`;
/** Packages that this person has on the list. */
export const listed = (a: Actor) =>
	sql<boolean>`(${manage(a)} or ${packs.id} in (select ${packs.id} from ${packs} left join ${mailboxes} on ${mailboxes.id}=${packs.mailboxId}
 where ${permitted(a)} and ${visible(a)} and ${packs.disposedAt} is null))`;
export async function custody(db: Database, a: Actor) {
	const manager = manage(a),
		read = can(a, "custody.export");
	const [info] = await db
		.select({
			manager,
			read,
			finance: rights(a, "finance"),
			documents: rights(a, "documents"),
			history: rights(a, "history"),
			offices: rights(a, "offices"),
			ownership: rights(a, "ownership"),
			matters: rights(a, "matters"),
			voting: rights(a, "voting"),
			today: sql<string>`${today}::text`,
			fiscal: {
				month: association.fiscalEndMonth,
				day: association.fiscalEndDay,
			},
		})
		.from(association)
		.where(or(manager, read));
	check(info);
	const boxes = await db
		.select({ id: mailboxes.id, title: mailboxes.title })
		.from(mailboxes)
		.where(allowedBoxes(a));
	// Named once: a second copy of the rule in the filter makes the database
	// compile it all again, which takes seconds.
	const open = db.$with("open").as(
		db
			.select({ id: packs.id })
			.from(packs)
			.leftJoin(mailboxes, eq(mailboxes.id, packs.mailboxId))
			.where(and(permitted(a), visible(a), isNull(packs.disposedAt))),
	);
	const downloadable = sql<boolean>`${open.id} is not null`;
	const list = await db
		.with(open)
		.select({
			id: packs.id,
			scope: packs.scope,
			from: packs.from,
			through: packs.through,
			createdAt: packs.createdAt,
			records: packs.records,
			files: packs.files,
			bytes: packs.bytes,
			digest: packs.digest,
			actor: user.name,
			office: offices.title,
			disposedAt: packs.disposedAt,
			disposition: packs.disposition,
			downloadable,
			eligible: sql<boolean>`(${manager} and ${packs.storageKey} is not null and (${packs.disposedAt} is not null or coalesce(${eligible},false)))`,
		})
		.from(packs)
		.leftJoin(open, eq(open.id, packs.id))
		.leftJoin(user, eq(user.id, packs.actorId))
		.leftJoin(offices, eq(offices.id, packs.officeId))
		.where(or(manager, downloadable))
		.orderBy(desc(packs.createdAt));
	return {
		manager: info.manager,
		today: info.today,
		fiscal: info.fiscal,
		boxes,
		options: scopes.filter((s) => (s === "mail" ? boxes.length : info[s])),
		list,
		rules: await db
			.select({ ...getTableColumns(policies), actor: user.name })
			.from(policies)
			.leftJoin(user, eq(user.id, policies.actorId))
			.where(manager)
			.orderBy(desc(policies.createdAt), desc(policies.id)),
		holds: await db
			.select({ ...getTableColumns(holds), actor: user.name })
			.from(holds)
			.leftJoin(user, eq(user.id, holds.actorId))
			.where(manager)
			.orderBy(desc(holds.createdAt)),
	};
}
export async function changeCustody(
	db: Database,
	a: Actor,
	input: Change,
	root?: string,
) {
	const files = createPrivateFiles(["custody"], root);
	if (input.kind === "prepare") {
		a = under(a, "custody.export");
		const data = await db.transaction((tx) => bundle(tx, a, input, root), {
			isolationLevel: "repeatable read",
			accessMode: "read only",
		});
		const storageKey = files.createKey("custody");
		await files.putObject(storageKey, data.bytes);
		let committing = false;
		try {
			return await db.transaction(async (tx) => {
				const { scope, mailboxId, from, through } = input;
				const gate = rights(a, scope, mailboxId);
				const [permitted] = await tx
					.select({ id: association.singleton })
					.from(association)
					.where(gate);
				check(permitted);
				if (data.versions.length) {
					const rows = await tx
						.select({ id: documentVersions.id })
						.from(documentVersions)
						.where(
							and(
								gate,
								scope === "matters" || scope === "voting"
									? visibleVersion(a)
									: libraryVersion(a),
								inArray(documentVersions.id, data.versions),
							),
						);
					check(rows.length === data.versions.length);
				}
				if (data.matters.length) {
					const open = await tx
						.select({ id: matters.id })
						.from(matters)
						.where(
							and(
								gate,
								readable(a, sql`matter.id`),
								inArray(matters.id, data.matters),
							),
						);
					check(open.length === data.matters.length);
				}
				const [saved] = await tx
					.insert(packs)
					.values({
						...author(a),
						scope,
						mailboxId,
						from,
						through,
						storageKey,
						versions: data.versions,
						matters: data.matters,
						bytes: data.bytes.length,
						digest: data.digest,
						records: data.records,
						files: data.files,
					})
					.returning({ id: packs.id });
				await log(tx, a, input.kind, saved.id);
				committing = true;
				return saved.id;
			});
		} finally {
			if (!committing) await files.deleteObject(storageKey);
		}
	}
	const allowed = manage(a);
	const result = await db.transaction(async (tx) => {
		const [grant] = await tx
			.select({ id: association.singleton })
			.from(association)
			.where(allowed)
			.for("update");
		check(grant);
		let id: string,
			cleanup: string | null = null;
		if (input.kind === "adopt") {
			const [saved] = await tx
				.insert(policies)
				.values({
					...author(a),
					scope: input.scope,
					days: input.days,
					reason: input.reason,
				})
				.returning({ id: policies.id });
			id = saved.id;
		} else if (input.kind === "hold") {
			const [saved] = await tx
				.insert(holds)
				.values({ ...author(a), scope: input.scope, reason: input.reason })
				.returning({ id: holds.id });
			id = saved.id;
		} else if (input.kind === "release") {
			const [saved] = await tx
				.update(holds)
				.set({
					releasedAt: new Date(),
					releasedBy: a.userId,
					releaseReason: input.reason,
				})
				.where(and(allowed, eq(holds.id, input.id), isNull(holds.releasedAt)))
				.returning({ id: holds.id });
			check(saved);
			id = saved.id;
		} else {
			const gate = and(
				allowed,
				eq(packs.id, input.id),
				eq(packs.digest, input.digest),
			);
			const [entry] = await tx
				.select({ key: packs.storageKey, disposed: packs.disposedAt })
				.from(packs)
				.where(gate)
				.for("update");
			check(entry?.key);
			if (!entry.disposed) {
				const [saved] = await tx
					.update(packs)
					.set({
						disposedBy: a.userId,
						disposedAt: new Date(),
						disposition: input.reason,
					})
					.where(and(gate, isNull(packs.disposedAt), eligible))
					.returning({ id: packs.id });
				check(
					saved,
					"Disposition requires an elapsed retention policy and no active hold.",
				);
			}
			id = input.id;
			cleanup = entry.key;
		}
		await log(tx, a, input.kind, id);
		return { id, cleanup };
	});
	// Revoke delivery durably before unlinking. A failed unlink remains retryable.
	if (result.cleanup) {
		await files.deleteObject(result.cleanup);
		await db
			.update(packs)
			.set({ storageKey: null })
			.where(
				and(
					allowed,
					eq(packs.id, result.id),
					eq(packs.storageKey, result.cleanup),
				),
			);
	}
	return result.id;
}
export async function download(
	db: Database,
	a: Actor,
	id: string,
	root?: string,
) {
	const gate = and(
		eq(packs.id, id),
		permitted(a),
		visible(a),
		isNull(packs.disposedAt),
	);
	const [row] = await db
		.select({
			key: packs.storageKey,
			digest: packs.digest,
			bytes: packs.bytes,
			scope: packs.scope,
		})
		.from(packs)
		.leftJoin(mailboxes, eq(mailboxes.id, packs.mailboxId))
		.where(gate);
	check(row?.key);
	const { body } = await createPrivateFiles(["custody"], root).getObject(
		row.key,
	);
	const bytes = await boundedBody(body, sizeLimit, AbortSignal.timeout(30000));
	check(bytes.byteCount === row.bytes && bytes.hash === row.digest);
	await db.transaction(async (tx) => {
		const [current] = await tx
			.select({ id: packs.id })
			.from(packs)
			.leftJoin(mailboxes, eq(mailboxes.id, packs.mailboxId))
			.where(and(gate, eq(packs.digest, row.digest)))
			.for("share", { of: packs });
		check(current);
		await log(tx, under(a, "custody.export"), "download", id);
	});
	const response = fileDelivery({
		contentType: "application/zip",
		filename: `${row.scope}-${await referenceFor(db, id)}.zip`,
		download: true,
		inlineTypes: [],
	});
	return new Response(new Uint8Array(bytes.bytes), {
		headers: { ...response.headers, "Cache-Control": "private, no-store" },
	});
}
