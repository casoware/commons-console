import { fileDelivery } from "@formless63/file-delivery";
import { and, desc, eq, isNull, type SQL, sql } from "drizzle-orm";
import {
	funds,
	ledgerAccounts,
	publications as p,
	people,
	properties,
} from "#/db/schema";
import { zoneOf } from "#/features/properties/access.server";
import { type Actor, can, under } from "../access/access-sql.server";
import { fingerprint, lockBilling, logChange } from "../billing/context.server";
import { fileLinks } from "../documents/browse.server";
import { namedHomes } from "../properties/address";
import { referenceFor } from "../references/references.server";
import type { Database } from "../site/site.server";
import { handlesClosings } from "./closings.server";
import { check, feeState, invoiceFee, mayRelease } from "./fees.server";
import { notify, type Queue } from "./notice.server";
import { processing } from "./processing";
import { resolveRoute } from "./routing.server";
import {
	closingChecks as checks,
	formEvents,
	homeClosings,
	submissionInvoices as links,
	statements as packets,
	submissions as s,
	submissionFiles,
} from "./schema";
import { assemble, publicFiles, statementPDF } from "./statements.server";
import { link, personal, recorded, reviewer } from "./visibility.server";

function rights(a: Actor) {
	const verify = handlesClosings(a);
	const treasury = sql<boolean>`(${can(a, "accounting.view")} and ${can(a, "properties.view")})`;
	const scope = (action: string) =>
		sql<boolean>`(${treasury} and ${can(a, action)})`;
	return {
		verify,
		revoke: verify,
		issue: scope("accounting.post"),
		prepare: scope("closings.prepare"),
		release: scope("closings.release"),
	};
}
function assigned(a: Actor, id: string) {
	return sql<boolean>`exists(select 1 from ${s} where ${s.id}=${id} and ${reviewer(a)} and ${s.userId} is distinct from ${a.userId})`;
}
export async function desk(db: Database, a: Actor, id: string) {
	const r = rights(a),
		scope = assigned(a, id);
	const [row] = await db
		.select({
			access: r,
			destination: sql<
				string | null
			>`case when ${r.verify} or ${r.release} then ${s.receiptEmail} end`,
			fee: p.fee,
			template: p.template,
			recorded,
			settlement: feeState,
			releaseOK: mayRelease,
		})
		.from(s)
		.leftJoin(p, eq(p.id, s.revisionId))
		.where(and(scope, eq(s.id, id)));
	check(row);
	const closing = row.recorded || row.template === "closing";
	const [verified] = closing
		? await db
				.select()
				.from(checks)
				.where(
					and(
						scope,
						eq(checks.submissionId, id),
						sql`(${r.verify} or ${r.prepare} or ${r.release} or ${r.issue})`,
					),
				)
		: [];
	const checkAuthority = closing && !verified && row.access.verify;
	const issue =
		!!row.fee &&
		!row.settlement &&
		row.access.issue &&
		(!closing || (!!verified && !verified.revokedAt));
	const options = sql`(${scope} and (${r.verify} or ${r.issue}))`;
	const needParty = checkAuthority || (issue && !closing);
	const parties = needParty
		? await db
				.select({ id: people.id, name: people.name })
				.from(people)
				.where(options)
				.orderBy(people.name)
		: [];
	const homes = needParty
		? await db
				.select({
					id: properties.id,
					lot: properties.lotId,
					street: properties.streetAddress,
				})
				.from(properties)
				.where(and(options, eq(properties.status, "active")))
		: [];
	const income = issue
		? await db
				.select({
					id: ledgerAccounts.id,
					name: ledgerAccounts.name,
					code: ledgerAccounts.code,
				})
				.from(ledgerAccounts)
				.where(
					and(
						scope,
						r.issue,
						eq(ledgerAccounts.active, true),
						eq(ledgerAccounts.kind, "income"),
					),
				)
		: [];
	const categories = issue
		? await db
				.select({ id: funds.id, name: funds.name })
				.from(funds)
				.where(and(scope, r.issue, eq(funds.active, true)))
		: [];
	const [charge] = row.settlement
		? await db
				.select({ invoice: links.invoiceId })
				.from(links)
				.where(
					and(scope, can(a, "accounting.view"), eq(links.submissionId, id)),
				)
		: [];
	const history = verified
		? await db
				.select()
				.from(packets)
				.where(
					and(
						scope,
						eq(packets.submissionId, id),
						sql`(${r.prepare} or ${r.release})`,
					),
				)
				.orderBy(desc(packets.createdAt))
		: [];
	const documents =
		verified && !verified.revokedAt && row.access.prepare
			? await publicFiles(db, sql`(${scope} and ${r.prepare})`)
			: [];
	const [confirmed] = verified
		? await db
				.select({
					street: properties.streetAddress,
					payer: people.name,
				})
				.from(properties)
				.innerJoin(people, eq(people.id, verified.payerId))
				.where(
					and(
						scope,
						can(a, "properties.view"),
						eq(properties.id, verified.propertyId),
					),
				)
		: [];
	return {
		destination: row.destination,
		verified: verified ?? null,
		confirmed: confirmed ?? null,
		checkAuthority,
		issue,
		parties,
		homes: namedHomes(homes, { lots: true }),
		income,
		funds: categories,
		invoice: charge?.invoice,
		history,
		documents,
		recorded: row.recorded,
		releaseOK: row.releaseOK,
		access: row.access,
	};
}

export async function processRequest(
	db: Database,
	a: Actor,
	raw: unknown,
	queue: Queue = notify,
) {
	const c = processing.parse(raw);
	a = under(
		a,
		{
			verify: "closings.verify",
			revoke: "closings.verify",
			issue: "accounting.post",
			prepare: "closings.prepare",
			release: "closings.release",
		}[c.kind],
	);
	const right = rights(a)[c.kind];
	const allowed = sql<boolean>`(${assigned(a, c.id)} and ${right})`;
	return db.transaction(async (tx) => {
		await lockBilling(tx, allowed);
		const [current] = await tx
			.select({
				request: s,
				fee: p.fee,
				template: p.template,
				recorded,
				releaseOK: mayRelease,
			})
			.from(s)
			.leftJoin(p, eq(p.id, s.revisionId))
			.where(and(allowed, eq(s.id, c.id), eq(s.version, c.version)))
			.for("update", { of: s });
		check(current);
		const { request, fee } = current;
		const closing = current.recorded || current.template === "closing";
		check(closing || c.kind === "issue");
		check(request.status !== "denied" || c.kind === "revoke");
		const [verified] = await tx
			.select()
			.from(checks)
			.where(and(allowed, eq(checks.submissionId, c.id)))
			.for("update");
		check(!verified?.revokedAt);
		const author = { actorId: a.userId, officeId: a.officeId ?? null };
		let subject: string = c.id;
		const notifyRecipient = c.kind === "release";
		if (c.kind === "verify") {
			check(!verified);
			// Somebody called or wrote to the board about a closing that it recorded,
			// so there may be no file. Its home is known already.
			if (current.recorded) {
				const [known] = await tx
					.select({ home: homeClosings.propertyId })
					.from(homeClosings)
					.where(and(allowed, eq(homeClosings.submissionId, c.id)));
				check(known?.home === c.propertyId);
			} else check(c.evidenceId);
			const [proof] = await tx
				.select({ id: submissionFiles.id })
				.from(submissionFiles)
				.where(
					and(
						allowed,
						c.evidenceId ? eq(submissionFiles.id, c.evidenceId) : sql`false`,
						eq(submissionFiles.submissionId, c.id),
					),
				);
			const [party] = await tx
				.select({ id: people.id })
				.from(people)
				.innerJoin(properties, eq(properties.id, c.propertyId))
				.where(
					and(
						allowed,
						eq(people.id, c.payerId),
						eq(properties.status, "active"),
					),
				)
				.for("share");
			check((proof || !c.evidenceId) && party);
			const route = await resolveRoute(tx, a, c.route, "forms.assign");
			await tx.insert(checks).values({
				...author,
				submissionId: c.id,
				authority: c.authority,
				propertyId: c.propertyId,
				payerId: c.payerId,
				evidenceId: c.evidenceId,
			});
			await tx.insert(formEvents).values({
				submissionId: c.id,
				kind: "assign",
				userId: a.userId,
				officeId: a.officeId,
				message: "",
				...route,
			});
			const [updated] = await tx
				.update(s)
				.set({
					...route,
					handlerId: null,
					handledAt: null,
					version: c.version + 1,
				})
				.where(and(eq(s.id, c.id), allowed, eq(s.version, c.version)))
				.returning({ id: s.id });
			check(updated);
		} else {
			check(!closing || verified);
			if (c.kind === "revoke") {
				await tx
					.update(checks)
					.set({ revokedAt: new Date(), revokedBy: a.userId, reason: c.reason })
					.where(and(allowed, eq(checks.submissionId, c.id)));
			} else if (c.kind === "issue") {
				check(
					fee &&
						(!closing ||
							(c.propertyId === verified.propertyId &&
								c.payerId === verified.payerId)),
				);
				subject = await invoiceFee(tx, a, allowed, request, fee, closing, c);
			} else if (c.kind === "prepare") {
				const snapshot = await assemble(
					tx,
					allowed,
					verified.propertyId,
					c.asOf,
					c.notes,
					c.documents,
				);
				const [packet] = await tx
					.insert(packets)
					.values({ ...author, submissionId: c.id, asOf: c.asOf, snapshot })
					.returning({ id: packets.id });
				subject = packet.id;
			} else {
				check(current.releaseOK);
				const [latest] = await tx
					.select()
					.from(packets)
					.where(and(allowed, eq(packets.submissionId, c.id)))
					.orderBy(desc(packets.createdAt))
					.limit(1)
					.for("update");
				check(latest?.id === c.packet && !latest.releasedAt);
				const snapshot = await assemble(
					tx,
					allowed,
					verified.propertyId,
					latest.asOf,
					latest.snapshot.notes,
					latest.snapshot.documents.map((d) => d.id),
				);
				check(fingerprint(snapshot) === fingerprint(latest.snapshot));
				const [released] = await tx
					.update(packets)
					.set({
						releasedAt: new Date(),
						releasedBy: a.userId,
						releasedOfficeId: a.officeId,
					})
					.where(
						and(allowed, eq(packets.id, c.packet), isNull(packets.releasedAt)),
					)
					.returning({ id: packets.id });
				check(released);
				subject = c.packet;
			}
			if (c.kind !== "issue") {
				const [updated] = await tx
					.update(s)
					.set({ version: c.version + 1 })
					.where(and(allowed, eq(s.id, c.id), eq(s.version, c.version)))
					.returning({ id: s.id });
				check(updated);
				if (notifyRecipient && request.receiptEmail)
					await queue(tx, c.id, c.version + 1);
			}
		}
		await logChange(tx, a, "submission", c.id, c.kind, { subject });
		return subject;
	});
}

function deliveryRights(view: SQL) {
	return and(
		view,
		mayRelease,
		sql`${s.status}<>'denied' and ${checks.revokedAt} is null and ${packets.releasedAt} is not null and not exists(select 1 from closing_statement newer where newer.submission_id=${s.id} and newer.created_at>${packets.createdAt})`,
	);
}
function released(db: Database, view: SQL) {
	return db
		.select({
			id: packets.id,
			request: packets.submissionId,
			asOf: packets.asOf,
			snapshot: packets.snapshot,
			releasedAt: packets.releasedAt,
		})
		.from(packets)
		.innerJoin(checks, eq(checks.submissionId, packets.submissionId))
		.innerJoin(s, eq(s.id, checks.submissionId))
		.where(deliveryRights(view));
}
export async function delivered(db: Database, view: SQL) {
	const [item] = await released(db, view);
	if (!item?.releasedAt) return null;
	const docs = await publicFiles(
		db,
		sql`exists(select 1 from ${s} where ${view})`,
		item.snapshot.documents.map((d) => d.id),
	);
	// Only public documents, so the addresses are the public ones.
	const link = await fileLinks(
		db,
		null,
		docs.map(({ id }) => id),
	);
	return {
		id: item.id,
		asOf: item.asOf,
		documents: docs.map(({ id, name }) => ({ id, name, href: link(id) })),
	};
}
export async function downloadStatement(
	db: Database,
	id: string,
	token: string | null,
	a: Actor | null,
) {
	// For a closing that the board recorded, whoever releases the statement hands
	// it over. Nobody else has an account or a link for it.
	const view = token
		? link(token)
		: a
			? sql`(${personal(a)} or (${recorded} and ${reviewer(a)} and ${rights(a).release}))`
			: sql`false`;
	const find = () => released(db, sql`(${view} and ${packets.id}=${id})`);
	const [item] = await find();
	check(item?.releasedAt);
	const pdf = await statementPDF(
		await referenceFor(db, item.request),
		item.asOf,
		item.releasedAt,
		item.snapshot,
		await zoneOf(db),
	);
	check((await find()).length);
	const delivery = fileDelivery({
		contentType: "application/pdf",
		filename: `Statement-${item.asOf}.pdf`,
		download: true,
		inlineTypes: [],
	});
	return new Response(new Uint8Array(pdf), {
		headers: { ...delivery.headers, "Cache-Control": "private, no-store" },
	});
}
