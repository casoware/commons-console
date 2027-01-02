// The closings of homes: what the people who sell or buy a home sent with the
// closing request, and what the board recorded itself. Both are submissions, so
// verifying, the fee, the statement and its release are the same for both.
import { randomUUID } from "node:crypto";
import {
	and,
	desc,
	eq,
	inArray,
	isNotNull,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import {
	matters,
	offices,
	propertyRelationships as owners,
	publications as p,
	properties,
	user,
} from "#/db/schema";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { PublicError } from "#/lib/public-error";
import { type Actor, can, under } from "../access/access-sql.server";
import {
	choices,
	linkedThreads,
	linkThread,
	mayLink,
	unlinkThread,
} from "../correspondence/links.server";
import { readable as matterReadable } from "../matters/access.server";
import { type Database, today } from "../properties/access.server";
import {
	namedHomes,
	recordedAddress,
	shortAddress,
	streetKey,
} from "../properties/address";
import type { Field } from "../site/input";
import { live } from "../site/site.server";
import {
	addressChange,
	type ClosingChange,
	type ClosingInput,
	closingChange,
	closingInput,
	nearDays,
	reporters,
} from "./closing";
import { type Fee, quote } from "./fee";
import {
	type Answer,
	homeClosings as c,
	closingChecks as checks,
	formEvents,
	formNotices as notices,
	submissions as s,
} from "./schema";
import { visible } from "./visibility.server";

type Reader = Pick<Database, "select">;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Whoever verifies closing requests also records closings and says how they end. */
export const handlesClosings = (a: Actor) =>
	sql<boolean>`(${can(a, "forms.assign")} and ${can(a, "closings.verify")} and ${can(a, "properties.view")})`;
/** The same people who find the submission on the Forms screen. */
const seesClosings = (a: Actor) =>
	sql<boolean>`(${visible(a)} or ${can(a, "forms.assign")})`;

function refuseUnless(
	ok: unknown,
	message = "This closing is unavailable or your access has changed.",
): asserts ok {
	if (!ok) throw new PublicError(message);
}
const apart = (one: string, other: string) =>
	Math.abs(Date.parse(one) - Date.parse(other)) / 86400000;

// What a sent form says about the day and the home. A visitor types the address.
function answered(fields: Field[], answers: Answer[]) {
	const answer = (which: (field: Field) => boolean) => {
		const field = fields.find(which);
		return answers.find((one) => one.field === field?.id);
	};
	const home =
		answer((field) => field.type === "property") ??
		answer((field) => /address/i.test(field.label));
	return {
		day:
			answer((field) => field.type === "date" && /closing/i.test(field.label))
				?.value || null,
		propertyId: home?.propertyId,
		home: home?.propertyId ? recordedAddress(home.value) : home?.value || null,
	};
}

/**
 * What belongs to the closings that the board recorded: the conversations linked
 * to them, and which address got how many messages and until when a link works.
 */
async function around(
	db: Reader,
	a: Actor,
	rows: { id: string; email: string | null; version: number }[],
) {
	const ids = rows.map((row) => row.id);
	if (!ids.length) return () => ({ threads: [], mailed: [] });
	const threads = await linkedThreads(db, a, ids);
	const sent = await db
		.select({
			submission: notices.submissionId,
			version: notices.version,
			at: notices.attemptedAt,
			until: sql<
				string | null
			>`case when ${notices.followupDigest} is not null and ${notices.expiresAt}>statement_timestamp() then ${notices.expiresAt} end`,
		})
		.from(notices)
		.where(
			and(
				inArray(notices.submissionId, ids),
				inArray(notices.state, ["accepted", "uncertain"]),
				isNotNull(notices.attemptedAt),
			),
		)
		.orderBy(notices.attemptedAt);
	const moves = await db
		.select({
			submission: formEvents.submissionId,
			at: formEvents.createdAt,
			message: formEvents.message,
		})
		.from(formEvents)
		.where(
			and(
				inArray(formEvents.submissionId, ids),
				eq(formEvents.kind, "contact changed"),
			),
		)
		.orderBy(formEvents.createdAt);
	return (id: string) => {
		const row = rows.find((one) => one.id === id);
		const mailed = new Map<
			string,
			{ address: string; count: number; last: Date; until: string | null }
		>();
		for (const { submission, version, at, until } of sent) {
			if (!row || submission !== id || !at) continue;
			const next = moves.find((one) => one.submission === id && one.at > at);
			const address = next
				? addressChange.before(next.message ?? "")
				: row.email;
			if (!address) continue;
			mailed.set(address, {
				address,
				count: (mailed.get(address)?.count ?? 0) + 1,
				last: at,
				// Only the link of the present version opens the submission.
				until: version === row.version ? until : null,
			});
		}
		return {
			threads: threads
				.filter((one) => one.submission === id)
				.map(({ link, id, subject, editable }) => ({
					link,
					id,
					subject,
					editable,
				})),
			mailed: [...mailed.values()],
		};
	};
}

async function read(db: Reader, a: Actor, rule: SQL, id?: string) {
	const rows = await db
		.select({
			id: s.id,
			status: s.status,
			version: s.version,
			createdAt: s.createdAt,
			answers: s.answers,
			fields: p.fields,
			email: s.receiptEmail,
			closing: c,
			// The address of the home, as a form that somebody sent would give it.
			street: properties.streetAddress,
			checked: checks.propertyId,
			by: user.name,
			office: offices.title,
			matter: sql<{
				id: string;
				title: string;
			} | null>`(select jsonb_build_object('id',m.id,'title',m.title) from ${matters} m where m.id=${c.matterId} and ${matterReadable(a, c.matterId)})`,
			handles: handlesClosings(a),
			reads: sql<boolean>`coalesce(${visible(a)},false)`,
			today: sql<string>`${today}::text`,
		})
		.from(s)
		.leftJoin(c, eq(c.submissionId, s.id))
		.leftJoin(p, eq(p.id, s.revisionId))
		.leftJoin(checks, eq(checks.submissionId, s.id))
		.leftJoin(properties, eq(properties.id, c.propertyId))
		.leftJoin(user, eq(user.id, c.recordedBy))
		.leftJoin(offices, eq(offices.id, c.officeId))
		.where(
			and(
				rule,
				or(eq(p.template, "closing"), isNotNull(c.recordedBy)),
				id ? eq(s.id, id) : undefined,
			),
		)
		.orderBy(desc(s.createdAt));
	if (!rows.length) return [];
	const register = await db
		.select({ id: properties.id, street: properties.streetAddress })
		.from(properties)
		.where(can(a, "properties.view"));
	const streets = new Map(register.map((row) => [row.id, row.street]));
	// An address that two parcels share names neither of them.
	const named = new Map<string, string | null>();
	for (const { id, street } of register)
		named.set(streetKey(street), named.has(streetKey(street)) ? null : id);
	const bought = rows.some((row) => row.closing?.outcome === "closed")
		? await db
				.select({ home: owners.propertyId, day: owners.startsOn })
				.from(owners)
				.where(and(can(a, "properties.view"), eq(owners.role, "owner")))
		: [];
	const more = await around(
		db,
		a,
		rows.filter((row) => row.closing?.recordedBy && (row.reads || row.handles)),
	);
	return rows.map((row) => {
		const { closing } = row;
		const form = answered(row.fields ?? [], row.answers);
		const propertyId =
			closing?.propertyId ??
			row.checked ??
			form.propertyId ??
			(form.home && named.get(streetKey(form.home))) ??
			null;
		const opens = !!propertyId && streets.has(propertyId);
		const street =
			(propertyId && streets.get(propertyId)) || row.street || null;
		const day = closing?.expectedOn ?? form.day;
		const outcome = closing?.outcome ?? null;
		const closedOn = closing?.closedOn ?? null;
		const details = row.reads || row.handles;
		const pending = !outcome && row.status !== "denied";
		return {
			id: row.id,
			createdAt: row.createdAt,
			denied: row.status === "denied",
			// Only for whoever may open the home.
			propertyId: opens ? propertyId : null,
			home: street ? shortAddress(street) : form.home,
			day,
			outcome,
			closedOn,
			revision: closing?.revision ?? 0,
			handles: row.handles,
			open: pending,
			// Its day is over and nobody said whether it closed.
			due:
				pending &&
				!!day &&
				day < row.today &&
				(!closing?.askOn || closing.askOn <= row.today),
			askOn: pending ? (closing?.askOn ?? null) : null,
			// The register has the new owner already.
			transferred:
				!!closedOn &&
				bought.some(
					({ home, day }) =>
						home === propertyId && !!day && apart(day, closedOn) <= nearDays,
				),
			recorded: closing?.recordedBy
				? { by: row.by ?? "", office: row.office }
				: null,
			details: details
				? {
						reporter: closing?.reporter ?? null,
						contact: closing?.contact ?? null,
						email: closing?.recordedBy ? row.email : null,
						phone: closing?.phone ?? null,
						buyers: closing?.buyers ?? null,
						notes: closing?.notes ?? null,
						matter: row.matter,
						// There is one, and this person may not open it.
						otherMatter: !!closing?.matterId && !row.matter,
						...more(row.id),
					}
				: null,
		};
	});
}
export type Closing = Awaited<ReturnType<typeof read>>[number];

/** The closings that this person may see, or the one of a submission. */
export const closingsFor = (db: Reader, a: Actor, id?: string) =>
	read(db, a, seesClosings(a), id);
/** The closings of one home that are not called off, the latest first. */
export async function closingsOfHome(db: Reader, a: Actor, propertyId: string) {
	return (await closingsFor(db, a)).filter(
		(row) =>
			row.propertyId === propertyId &&
			(row.open || (row.outcome === "closed" && !row.transferred)),
	);
}

const handling = (a: Actor) =>
	sql`exists(select 1 from (values(1)) as authority where ${handlesClosings(a)})`;
async function mustHandle(db: Reader, a: Actor) {
	const [access] = await db
		.select({ ok: handlesClosings(a) })
		.from(sql`(values(1)) as authority`);
	refuseUnless(access?.ok);
}
/** The closing request that is open now. A recorded closing has its fee and route. */
async function currentRequest(db: Reader, a: Actor) {
	const [form] = await db
		.select({
			id: p.id,
			fee: p.fee,
			fields: p.fields,
			route: {
				reviewerId: p.reviewerId,
				mailboxId: p.mailboxId,
				routeOfficeId: p.routeOfficeId,
				routeEveryone: p.routeEveryone,
			},
		})
		.from(p)
		.where(
			and(handling(a), eq(p.section, "form"), eq(p.template, "closing"), live),
		)
		.orderBy(desc(p.publishedAt))
		.limit(1);
	return form;
}
const unitOf = (form?: { fee: Fee | null; fields: Field[] }) =>
	form?.fields.find((field) => field.id === form.fee?.units);

/** What the window to record a closing offers. */
export async function closingChoices(db: Database, a: Actor, search: string) {
	await mustHandle(db, a);
	const allowed = handling(a);
	const homes = await db
		.select({
			id: properties.id,
			lot: properties.lotId,
			street: properties.streetAddress,
		})
		.from(properties)
		.where(and(allowed, eq(properties.status, "active")));
	const about = await db
		.select({ id: matters.id, label: matters.title })
		.from(matters)
		.where(
			and(
				allowed,
				matterReadable(a, sql`matter.id`),
				sql`${matters.status}<>'closed'`,
			),
		)
		.orderBy(matters.title);
	const form = await currentRequest(db, a);
	const [{ links }] = await db
		.select({ links: mayLink(a) })
		.from(sql`(values(1)) as authority`);
	return {
		links,
		homes: namedHomes(homes, { lots: true }),
		matters: about,
		threads: await choices(
			db,
			a,
			"thread",
			sql`(${allowed} and ${mayLink(a)})`,
			search,
		),
		// The fee of the closing request counts something that has to be said.
		units: unitOf(form)?.label ?? null,
	};
}
/** Closings of the home around that day, so that nobody records one twice. */
export async function closingsNear(
	db: Reader,
	a: Actor,
	{ propertyId, expectedOn }: { propertyId: string; expectedOn: string },
) {
	await mustHandle(db, a);
	return (await closingsFor(db, a)).filter(
		(row) =>
			row.propertyId === propertyId &&
			!row.denied &&
			row.outcome !== "off" &&
			(row.day
				? apart(row.day, expectedOn) <= nearDays
				: Date.now() - row.createdAt.getTime() <= nearDays * 86400000),
	);
}

const write = async (
	tx: Tx,
	a: Actor,
	id: string,
	action: "record" | ClosingChange["action"],
	...events: [
		kind: NonNullable<(typeof formEvents.$inferInsert)["kind"]>,
		message: string,
	][]
) => {
	await tx.insert(formEvents).values(
		events.map(([kind, message]) => ({
			submissionId: id,
			userId: a.userId,
			officeId: a.officeId,
			kind,
			message,
		})),
	);
	await appendAuditEvent(tx, {
		actor: createAuditActor("user", a.userId),
		subject: createAuditSubject("submission", id),
		action: `closing.${action}`,
		metadata: { officeId: a.officeId ?? null },
	});
};

async function openMatter(tx: Tx, a: Actor, id: string) {
	const [matter] = await tx
		.select({ id: matters.id })
		.from(matters)
		.where(and(eq(matters.id, id), matterReadable(a, id)));
	refuseUnless(matter, "That matter is unavailable.");
}

/**
 * Records a closing that somebody told the board about. It is a submission like
 * one of the closing request, in its first state and with the fee and the route
 * of that form. Nobody is sent anything.
 */
export async function recordClosing(db: Database, actor: Actor, raw: unknown) {
	const input: ClosingInput = closingInput.parse(raw);
	const a = under(actor, "closings.verify");
	return db.transaction(async (tx) => {
		// One at a time for a home, so that two people see each other's.
		const [home] = await tx
			.select({ id: properties.id })
			.from(properties)
			.where(
				and(
					handlesClosings(a),
					eq(properties.id, input.propertyId),
					eq(properties.status, "active"),
				),
			)
			.for("update");
		refuseUnless(home);
		refuseUnless(
			input.another || !(await closingsNear(tx, a, input)).length,
			"This home has a closing around that day already. Open it, or say that this is another one.",
		);
		if (input.matterId) await openMatter(tx, a, input.matterId);
		const form = await currentRequest(tx, a);
		const unit = unitOf(form);
		const answers = unit ? [{ field: unit.id, value: input.units }] : [];
		refuseUnless(
			!unit || (form?.fee && quote(form.fee, answers)),
			"The fee requires a positive whole quantity up to one million.",
		);
		const route = form?.route;
		const routed =
			route &&
			(route.reviewerId ||
				route.mailboxId ||
				route.routeOfficeId ||
				route.routeEveryone);
		const [{ id }] = await tx
			.insert(s)
			.values({
				nonce: randomUUID(),
				revisionId: form?.id,
				answers,
				receiptEmail: input.email || null,
				...(routed ? route : { routeEveryone: true }),
			})
			.returning({ id: s.id });
		await tx.insert(c).values({
			submissionId: id,
			propertyId: input.propertyId,
			expectedOn: input.expectedOn,
			reporter: input.reporter,
			contact: input.contact || null,
			phone: input.phone || null,
			buyers: input.buyers || null,
			notes: input.notes || null,
			matterId: input.matterId,
			recordedBy: a.userId,
			officeId: a.officeId,
		});
		if (input.threadId) await linkThread(tx, actor, input.threadId, id);
		await write(tx, a, id, "record", ["recorded", ""]);
		return id;
	});
}

const steps = {
	reschedule: "rescheduled",
	closed: "closed",
	wait: "not closed yet",
	off: "called off",
	reopen: "reopened",
} as const;
async function save(
	tx: Tx,
	a: Actor,
	row: Closing,
	action: keyof typeof steps,
	set: Partial<typeof c.$inferInsert>,
	message: string,
) {
	await tx
		.insert(c)
		.values({ submissionId: row.id, propertyId: row.propertyId, ...set })
		.onConflictDoUpdate({
			target: c.submissionId,
			set: { ...set, revision: sql`${c.revision}+1` },
		});
	await write(tx, a, row.id, action, [steps[action], message]);
}
/**
 * Corrects what was reported. The version of the submission stays, so a private
 * link that the contact has still works, and nobody is sent anything.
 */
async function correct(
	tx: Tx,
	a: Actor,
	row: Closing,
	input: Extract<ClosingChange, { action: "details" }>,
) {
	const { details: old } = row;
	refuseUnless(
		row.recorded && old,
		"These details came with the form that somebody sent.",
	);
	for (const link of input.unlink)
		await unlinkThread(tx, a, link, row.id, "Closing corrected");
	if (
		input.threadId &&
		!old.threads.some(
			({ id, link }) => id === input.threadId && !input.unlink.includes(link),
		)
	)
		await linkThread(tx, a, input.threadId, row.id);
	// A matter that this person may not open stays, unless another takes its place.
	const matterMoved = input.matterId !== (old.matter?.id ?? null);
	if (matterMoved && input.matterId) await openMatter(tx, a, input.matterId);
	const now = {
		contact: input.contact || null,
		phone: input.phone || null,
		buyers: input.buyers || null,
		notes: input.notes || null,
	};
	const changed = (
		[
			[
				"Reported by",
				old.reporter && reporters[old.reporter],
				reporters[input.reporter],
			],
			["Contact", old.contact, now.contact],
			["Phone", old.phone, now.phone],
			["Buyers", old.buyers, now.buyers],
			["Notes", old.notes, now.notes],
		] as const
	)
		.filter(([, before, after]) => (before || null) !== (after || null))
		.map(
			([label, before, after]) =>
				`${label}: ${before || "none"} → ${after || "none"}`,
		);
	// Without its title: not everybody who reads this may open it.
	if (matterMoved) changed.push("Matter changed");
	const email = input.email || null;
	const moved = email !== old.email;
	if (!changed.length && !moved) return;
	if (moved)
		await tx.update(s).set({ receiptEmail: email }).where(eq(s.id, row.id));
	await tx
		.update(c)
		.set({
			...now,
			reporter: input.reporter,
			...(matterMoved ? { matterId: input.matterId } : {}),
			revision: sql`${c.revision}+1`,
		})
		.where(eq(c.submissionId, row.id));
	await write(
		tx,
		a,
		row.id,
		"details",
		...(changed.length
			? [["details changed", changed.join("\n")] as ["details changed", string]]
			: []),
		...(moved
			? [
					["contact changed", addressChange.write(old.email, email)] as [
						"contact changed",
						string,
					],
				]
			: []),
	);
}
/** Another day, or how it ended. A form that somebody sent changes the same way. */
export async function changeClosing(db: Database, a: Actor, raw: unknown) {
	const change = closingChange.parse(raw);
	a = under(a, "closings.verify");
	return db.transaction(async (tx) => {
		const [locked] = await tx
			.select({ id: s.id, today: sql<string>`${today}::text` })
			.from(s)
			.where(and(eq(s.id, change.id), handlesClosings(a)))
			.for("update");
		refuseUnless(locked);
		const [row] = await read(tx, a, handlesClosings(a), change.id);
		refuseUnless(row && !row.denied);
		refuseUnless(
			row.revision === change.revision &&
				(change.action === "details" ||
					row.open === (change.action !== "reopen")),
			"Somebody else changed this closing first. Look at it again.",
		);
		switch (change.action) {
			case "details":
				return correct(tx, a, row, change);
			case "reschedule":
				return save(
					tx,
					a,
					row,
					change.action,
					{ expectedOn: change.expectedOn, askOn: null },
					`${row.day ? `${row.day} → ` : ""}${change.expectedOn}. ${change.reason}`,
				);
			case "closed":
				refuseUnless(
					change.closedOn <= locked.today,
					"Choose the day it closed. That day cannot be in the future.",
				);
				return save(
					tx,
					a,
					row,
					change.action,
					{ outcome: "closed", closedOn: change.closedOn, askOn: null },
					change.closedOn,
				);
			case "wait":
				return save(
					tx,
					a,
					row,
					change.action,
					{ askOn: sql`${locked.today}::date+7` as unknown as string },
					"",
				);
			case "off":
				return save(
					tx,
					a,
					row,
					change.action,
					{ outcome: "off", askOn: null },
					change.reason,
				);
			case "reopen":
				return save(
					tx,
					a,
					row,
					change.action,
					{ outcome: null, closedOn: null },
					change.reason,
				);
		}
	});
}
/**
 * The home changed hands, so nobody has to be asked whether the sale closed. The
 * caller holds the right to transfer it, which `permit` checks.
 */
export async function closeWithTransfer(
	tx: Tx,
	a: Actor,
	permit: SQL<boolean>,
	propertyId: string,
	effective: string,
) {
	for (const row of await read(tx, a, permit))
		if (
			row.propertyId === propertyId &&
			row.open &&
			row.day &&
			apart(row.day, effective) <= nearDays
		)
			await save(
				tx,
				a,
				row,
				"closed",
				{ outcome: "closed", closedOn: effective, askOn: null },
				`${effective}. Ownership transferred.`,
			);
}
