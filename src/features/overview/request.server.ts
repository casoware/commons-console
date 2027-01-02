import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { sql } from "drizzle-orm";
import { db } from "#/db";
import { queryNotifications } from "#/integrations/notifications/notifications.server";
import { refused } from "#/lib/public-error";
import { type Actor, requireActor } from "../access/access.server";
import { currentContext } from "../access/contexts.server";
import { dueDecisions } from "../access/review.server";
import { residentBilling } from "../billing/read.server";
import { fileLinks } from "../documents/browse.server";
import { listLibrary } from "../documents/publications.server";
import { readTree } from "../documents/tree.server";
import { unreadMail } from "../mail/inbox.server";
import { datesBetween } from "../meetings/dates.server";
import { calendar } from "../meetings/meetings.server";
import { today } from "../properties/access.server";
import { resident } from "../properties/households.server";
import type { Range } from "../reports/periods";
import { recentActivity } from "./activity.server";
import { cashByFund, money, onlyMoney } from "./money.server";
import { assignedWork, unread, waiting } from "./overview.server";

// A homeowner sees their homes, what the association released to them and the
// next meeting. Each list is the one of its own screen.
async function home(actor: Actor) {
	const [people, billing, meetings, library, tree] = await Promise.all([
		resident(db, actor),
		residentBilling(actor),
		calendar(db, actor),
		listLibrary(db, actor, { page: 0 }, false, { size: 60 }),
		readTree(db, actor),
	]);
	const next = meetings.find((meeting) => !meeting.past);
	// What the association shared with one of their homes, and what it released.
	const own = new Set(tree.shared.map((item) => item.id));
	const files = library.rows.map((row) => ({
		...row,
		shared: own.has(row.documentId),
		home: row.history.find((release) => release.home)?.home ?? null,
	}));
	const newest = [
		...files.filter((row) => row.shared).slice(0, 4),
		...files.filter((row) => !row.shared).slice(0, 4),
	];
	const names = new Map(people.homes.map(({ id, name }) => [id, name]));
	const received = await onlyMoney(
		db,
		billing.payments.map((row) => row.id),
	);
	const payments = [
		...billing.payments
			.filter((row) => received.has(row.id))
			.map((row) => ({ ...row, label: null })),
		...billing.imported,
	]
		.map(({ id, date, amount, label, propertyId }) => ({
			id,
			date,
			amount,
			label,
			home: names.get(propertyId ?? "") ?? null,
		}))
		.sort((a, b) => b.date.localeCompare(a.date))
		.slice(0, 4);
	const link = await fileLinks(
		db,
		actor,
		newest.map((row) => row.versionId),
	);
	return {
		today: people.today,
		invitations: people.invitations.map(({ id, home, claimedAt }) => ({
			id,
			home,
			claimed: !!claimedAt,
		})),
		homes: people.homes.map(({ id, name }) => {
			const open = billing.rows.filter(
				(bill) => bill.propertyId === id && bill.remaining > 0,
			);
			const dates = open.flatMap((bill) =>
				bill.installments
					.filter((part) => part.remaining > 0)
					.map((part) => part.dueOn),
			);
			return {
				id,
				name,
				invoices: open.length,
				outstanding: open.reduce((sum, bill) => sum + bill.remaining, 0),
				processing: open.reduce((sum, bill) => sum + bill.processing, 0),
				due: dates.sort()[0] ?? null,
			};
		}),
		meeting: next
			? {
					title: next.title,
					startsAt: next.startsAt,
					location: next.location,
					zone: next.zone,
				}
			: null,
		payments,
		documents: newest.map(({ versionId, name, shared, home, createdAt }) => ({
			versionId,
			href: link(versionId),
			name,
			shared,
			home,
			createdAt,
		})),
	};
}

// What the calendar has for the next weeks.
async function comingUp(actor: Actor) {
	const {
		rows: [{ from, to }],
	} = await db.execute<{ from: string; to: string }>(
		sql`select ${today}::text as from,(${today}+60)::text as to`,
	);
	return { today: from, rows: await datesBetween(db, actor, { from, to }) };
}
export async function cashFor(range: Range) {
	setResponseHeader("Cache-Control", "private, no-store");
	return cashByFund(db, await requireActor(getRequestHeaders()), range);
}

export async function read() {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		const actor = await requireActor(getRequestHeaders());
		const news = await queryNotifications(db, actor.userId, {
			unreadOnly: true,
			limit: 6,
		});
		const notices = news.notifications;
		if ((await currentContext(db, actor)) === "homeowner")
			return { kind: "home" as const, notices, home: await home(actor) };
		const [due, work, mine, books, unreadMails, dates, activity] =
			await Promise.all([
				dueDecisions(db, actor),
				waiting(db, actor),
				assignedWork(db, actor),
				money(db, actor),
				unreadMail(db, actor),
				comingUp(actor),
				recentActivity(db, actor),
			]);
		return {
			kind: "work" as const,
			notices,
			due,
			work,
			mine,
			books,
			unreadMails,
			dates,
			activity,
		};
	} catch (error) {
		throw refused(error, "The overview did not load. Refresh the page.");
	}
}
export type HomeOverview = Awaited<ReturnType<typeof home>>;
export async function counts() {
	setResponseHeader("Cache-Control", "private, no-store");
	const actor = await requireActor(getRequestHeaders());
	const [work, notices] = await Promise.all([
		waiting(db, actor),
		unread(db, actor),
	]);
	// Beside the screen where somebody works through them.
	return {
		notices,
		places: {
			"/app/approvals": work.requests,
			"/app/inbox": work.unassigned + work.mine,
			"/app/forms": work.forms,
			"/app/accounting": work.bank,
			"/app/vendors": work.bills,
			"/app/meetings": work.tasks,
			"/app/operations": work.held,
		} as Record<string, number>,
	};
}
