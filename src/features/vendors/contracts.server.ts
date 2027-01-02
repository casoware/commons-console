import {
	and,
	asc,
	desc,
	eq,
	getTableColumns,
	isNull,
	or,
	sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
	vendorContracts as awards,
	vendorBids as bids,
	vendorRecordFiles as files,
	meetingResolutions,
	meetings,
	vendorRecords as records,
	vendorConflicts,
	vendors,
} from "#/db/schema";
import { type Actor, under } from "../access/access-sql.server";
import { resolutionEligible } from "../meetings/meetings.server";
import { today } from "../properties/access.server";
import type { store } from "./evidence.server";
import type { Command } from "./input";
import { audit, author, ensure, lock, rights, type Tx } from "./rights.server";

const decision = alias(meetingResolutions, "decision");
const board = alias(meetings, "board");
function approval(a: Actor) {
	return and(
		eq(board.kind, "board"),
		isNull(board.cancelledAt),
		resolutionEligible(a, decision.id),
	);
}
export async function contractData(tx: Tx, a: Actor) {
	const r = rights(a);
	const proposals = await tx
		.select()
		.from(bids)
		.where(r.view)
		.orderBy(asc(bids.project), asc(bids.cents), asc(bids.received));
	const resolutions = await tx
		.select({
			id: decision.id,
			title: decision.title,
			meeting: board.title,
			starts: board.startsAt,
		})
		.from(decision)
		.innerJoin(board, eq(board.id, decision.meetingId))
		.where(and(r.award, approval(a)))
		.orderBy(desc(board.startsAt));
	const { resolutionId, ...fields } = getTableColumns(awards);
	const contracts = await tx
		.select({
			...fields,
			// A link the reader cannot open still counts as a link.
			linked: sql<boolean>`${resolutionId} is not null`,
			resolution: decision.title,
			meeting: board.title,
			resolutionId: decision.id,
		})
		.from(awards)
		.leftJoin(
			decision,
			and(eq(decision.id, resolutionId), resolutionEligible(a, resolutionId)),
		)
		.leftJoin(board, eq(board.id, decision.meetingId))
		.where(r.view)
		.orderBy(desc(awards.starts));
	const history = await tx
		.select()
		.from(records)
		.where(and(r.view, or(eq(records.kind, "service"), r.private)))
		.orderBy(desc(records.effective), desc(records.createdAt));
	const attachments = await tx
		.select({ id: files.id, name: files.name, recordId: files.recordId })
		.from(files)
		.where(r.private);
	const [clock] = await tx
		.select({ day: today })
		.from(sql`(values(1)) as clock`)
		.where(r.view);
	ensure(clock);
	return {
		proposals,
		resolutions,
		contracts,
		history,
		attachments,
		today: clock.day,
	};
}
type Change = Extract<Command, { action: "bid" | "award" | "record" }>;
export async function contractChange(
	tx: Tx,
	a: Actor,
	c: Change,
	storage: typeof store,
	pending: string[],
) {
	a = under(a, c.action === "award" ? "vendors.approve" : "vendors.correct");
	const access = rights(a);
	const right =
		c.action === "award"
			? access.award
			: c.action === "record" && (c.kind !== "service" || c.file)
				? access.changePrivate
				: access.edit;
	await lock(tx, right);
	if (c.action === "award") {
		const { action, ...change } = c;
		const [bid] = await tx
			.select({ project: bids.project })
			.from(bids)
			.innerJoin(vendors, eq(vendors.id, bids.vendorId))
			.where(
				and(
					right,
					eq(bids.id, c.bidId),
					eq(vendors.active, true),
					sql`not exists(select 1 from ${vendorConflicts} where ${vendorConflicts.vendorId}=${bids.vendorId} and ${vendorConflicts.userId}=${a.userId} and ${vendorConflicts.resolvedAt} is null)`,
				),
			);
		ensure(bid);
		if (c.resolutionId) {
			const [adopted] = await tx
				.select({ id: decision.id })
				.from(decision)
				.innerJoin(board, eq(board.id, decision.meetingId))
				.where(and(right, approval(a), eq(decision.id, c.resolutionId)))
				.for("share");
			ensure(adopted, "That resolution cannot be linked.");
		}
		const window = (
			opens: string | null,
			by: string | null,
			remind: string | null,
		) =>
			(!opens || (!!by && opens <= by)) && (!remind || (!!by && remind < by));
		ensure(
			(!c.ends || c.starts <= c.ends) &&
				window(null, c.ends, c.expiresReminder) &&
				window(c.renewOpens, c.renewBy, c.renewReminder) &&
				window(c.cancelOpens, c.cancelBy, c.cancelReminder),
			"Check dates. Give each window a deadline and set reminders before it.",
		);
		const [saved] = await tx
			.insert(awards)
			.values({ ...change, ...author(a), project: bid.project })
			.returning({ id: awards.id });
		await audit(tx, a, action, saved.id, "vendor_contract");
		return saved.id;
	}
	const [activeVendor] = await tx
		.select({ id: vendors.id })
		.from(vendors)
		.where(and(right, eq(vendors.id, c.vendorId), eq(vendors.active, true)));
	ensure(activeVendor);
	if (c.action === "bid") {
		const { action, ...data } = c;
		const [prior] = await tx
			.select({ id: awards.id })
			.from(awards)
			.where(and(right, eq(awards.project, c.project)));
		ensure(!prior, "Use a new project name for a new selection.");
		const [saved] = await tx
			.insert(bids)
			.values({ ...data, ...author(a) })
			.returning({ id: bids.id });
		await audit(tx, a, action, saved.id, "vendor_bid");
		return saved.id;
	}
	const { action, file, ...data } = c;
	if (c.bidId) {
		const [bid] = await tx
			.select({ id: bids.id })
			.from(bids)
			.where(and(right, eq(bids.id, c.bidId), eq(bids.vendorId, c.vendorId)));
		ensure(bid);
	}
	if (c.replaces) {
		const [old] = await tx
			.select({ id: records.id })
			.from(records)
			.where(
				and(
					right,
					eq(records.id, c.replaces),
					eq(records.vendorId, c.vendorId),
					eq(records.kind, c.kind),
					sql`${records.effective}<=${c.effective}::date`,
				),
			);
		ensure(old, "Choose a previous record of this kind from the same vendor.");
	}
	ensure(
		(!c.expires || (c.kind !== "service" && c.expires >= c.effective)) &&
			(!c.remind || (c.expires && c.remind < c.expires)),
		"Check the expiry and reminder dates.",
	);
	const [saved] = await tx
		.insert(records)
		.values({ ...data, ...author(a) })
		.returning({ id: records.id });
	if (file) await storage.attach(tx, a, saved.id, file, pending);
	await audit(tx, a, action, saved.id, "vendor_record");
	return saved.id;
}
