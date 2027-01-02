import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { sql } from "drizzle-orm";
import { monthFrom, weeksOf } from "#/components/ui/month";
import { db } from "#/db";
import { requireActor } from "#/features/access/access.server";
import { report } from "#/lib/fault.server";
import {
	desk,
	feed,
	update as saveNotice,
	unsubscribe,
} from "../communications/notices.server";
import { today } from "../properties/access.server";
import { datesBetween } from "./dates.server";
import { calendar, explanation, update, workspace } from "./meetings.server";

function actor() {
	setResponseHeader("Cache-Control", "private, no-store");
	return requireActor(getRequestHeaders());
}
export const readEvents = async () => {
	const a = await actor();
	return { ...(await workspace(db, a)), notices: await feed(db, a) };
};
// The days that a month of the calendar shows, or the months of the list.
function daysShown(month: string, months: number, now: string) {
	if (months === 1) {
		const weeks = weeksOf(month);
		return { from: weeks[0][0], to: weeks[weeks.length - 1][6] };
	}
	const end = new Date(`${monthFrom(month, months)}-01T00:00:00Z`);
	end.setUTCDate(0);
	return {
		from: month === now.slice(0, 7) ? now : `${month}-01`,
		to: end.toISOString().slice(0, 10),
	};
}
export async function readDates(asked: string | undefined, months: number) {
	const a = await actor();
	const { rows } = await db.execute<{ now: string }>(
		sql`select ${today}::text as now`,
	);
	const { now } = rows[0];
	const month = asked ?? now.slice(0, 7);
	return {
		today: now,
		month,
		rows: await datesBetween(db, a, daysShown(month, months, now)),
	};
}
export const readDesk = async () => desk(db, await actor());
export async function changeEvent(input: unknown) {
	try {
		await update(db, await actor(), input);
		return { ok: true as const };
	} catch (error) {
		report(error, "update event");
		return { ok: false as const, message: explanation(error) };
	}
}
export const changeNotice = async (input: unknown) =>
	saveNotice(db, await actor(), input);
export async function dashboard() {
	const a = await actor();
	return { events: await calendar(db, a), notices: await feed(db, a) };
}
export async function stop(token: string) {
	setResponseHeader("Cache-Control", "private, no-store");
	return unsubscribe(db, token);
}
