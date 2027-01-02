// Mailings that go out by themselves under a rule of the association: the
// notice of a meeting on a postcard, and the annual letter with statements. Each
// becomes an announcement, so what was sent, to whom and how is one list. A
// person prints and mails the pack, and nothing else waits for anybody.
import { createHash } from "node:crypto";
import {
	and,
	asc,
	desc,
	eq,
	getTableColumns,
	gt,
	inArray,
	isNull,
	lte,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import { db } from "#/db";
import { association } from "#/db/schema";
import { env } from "#/env";
import {
	appendAuditEvent,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import type { Letter } from "#/lib/letter.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { type Actor, can, enrolled } from "../access/access-sql.server";
import { holders, type Notify, notify } from "../access/review.server";
import { zonedFormat } from "../access/time";
import { type FiscalEnd, fiscalYear } from "../accounting/fiscal";
import {
	auditedBy,
	type Poster,
	permittedFor,
} from "../accounting/poster.server";
import { meetings } from "../meetings/schema";
import { wants } from "../notifications/choices.server";
import { withheldAmong } from "../outbound/gate.server";
import { plusDays } from "../payments/model";
import {
	currentLink,
	type Database,
	dayOf,
	ensure,
	postalAddress,
	today as todayNow,
} from "../properties/access.server";
import { recordedAddress, sortHomes } from "../properties/address";
import { currentChoice } from "../properties/communication.server";
import {
	contactChoices as choices,
	contactIssues as issues,
	propertyRelationships as links,
	people,
	properties,
} from "../properties/schema";
import { monthEnd } from "../reports/periods";
import { longDay, periodText, type Statement } from "../reports/statement";
import { ownerStatement } from "../reports/statements.server";
import {
	defaultTexts,
	defaultTitle,
	type Enclosure,
	fillIn,
	isOn,
	type MailingAction,
	type MailingKind,
	type MailingSettings,
	mailingKinds,
	noMailing,
	type Period,
	placeOf,
	type SettingsOf,
	textLimit,
} from "./mailings";
import { renderCards, renderEnclosed } from "./print.server";
import {
	noticeDeliveries as deliveries,
	mailings,
	notices,
	mailingRules as rules,
} from "./schema";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Rule = typeof rules.$inferSelect;
type Mailing = typeof mailings.$inferSelect;
export const mailingFiles = createPrivateFiles(["mailings"]);

const publishes = (a: Actor) =>
	sql<boolean>`(${can(a, "announcements.publish")} and ${can(a, "announcements.send")})`;
/** Whoever prepares or sends announcements sees what goes out by itself. */
const sees = (a: Actor) =>
	sql<boolean>`(${can(a, "announcements.manage")} or ${can(a, "announcements.publish")} or ${can(a, "announcements.send")})`;
/** The application, acting under a rule that the association set. */
const ruleActor = (rule: Rule) => ({
	via: "policy" as const,
	rule: "mailing" as const,
	revision: rule.revision,
	userId: rule.actorId,
	officeId: rule.officeId ?? undefined,
});
const log = (
	tx: Tx,
	actor: Poster,
	id: string,
	operation: string,
	metadata: Record<string, unknown> = {},
) =>
	appendAuditEvent(tx, {
		...auditedBy(actor, metadata),
		subject: createAuditSubject("mailing", id),
		action: `mailing.${operation}`,
	});

async function settingsOf(tx: Tx, allowed: SQL<boolean>, lock = false) {
	const query = tx
		.select({
			name: association.displayName,
			legal: association.legalName,
			contact: association.contactAddress,
			remit: association.remittanceAddress,
			zone: association.timezone,
			month: association.fiscalEndMonth,
			day: association.fiscalEndDay,
			today: sql<string>`${todayNow}::text`,
		})
		.from(association)
		.where(allowed);
	const [row] = await (lock ? query.for("update") : query);
	ensure(row);
	return {
		...row,
		name: row.name || row.legal || "",
		from: (row.contact || row.remit || "")
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean),
	};
}
type Sender = Awaited<ReturnType<typeof settingsOf>>;

/** The rule of each kind that counts now. */
async function newest(tx: Pick<Tx, "selectDistinctOn">) {
	const rows = await tx
		.selectDistinctOn([rules.kind])
		.from(rules)
		.orderBy(rules.kind, desc(rules.revision));
	return rows;
}

const meetingFields = {
	...getTableColumns(meetings),
	day: dayOf(meetings.startsAt),
	approvedOn: sql<string | null>`${dayOf(meetings.approvedAt)}`,
};
/** The meetings ahead whose owners are told by post and email. */
const meetingsAhead = (tx: Tx, allowed: SQL<boolean>) =>
	tx
		.select(meetingFields)
		.from(meetings)
		.where(
			and(
				allowed,
				isNull(meetings.cancelledAt),
				gt(meetings.startsAt, sql`statement_timestamp()`),
				or(eq(meetings.kind, "annual"), meetings.sendNotice),
			),
		)
		.orderBy(asc(meetings.startsAt), asc(meetings.id));
type Meeting = Awaited<ReturnType<typeof meetingsAhead>>[number];

export type Planned = {
	kind: MailingKind;
	key: string;
	title: string;
	// The day it goes out, and the day its text is there to check.
	on: string;
	draftOn: string | null;
	// Its day was over before the rule was set, so it waits for somebody.
	passed: boolean;
	meeting?: Meeting;
	rule: Rule;
	row?: Mailing;
};
const inYear = (year: number, on: string) =>
	on === "02-29" && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))
		? `${year}-02-28`
		: `${year}-${on}`;
const wasMade = (rows: Mailing[], kind: MailingKind, key: string) =>
	rows.some(
		(row) => row.kind === kind && row.key === key && row.state !== "draft",
	);
/** What goes out next, and what waits for a meeting to be approved. */
async function plan(tx: Tx, allowed: SQL<boolean>, today: string) {
	const current = await newest(tx);
	const planned: Planned[] = [];
	const waiting: string[] = [];
	if (!current.some((rule) => isOn(rule.settings))) return { planned, waiting };
	const ahead = await meetingsAhead(tx, allowed);
	const rows = await tx
		.select()
		.from(mailings)
		.where(and(allowed, eq(mailings.issue, 1)));
	for (const rule of current) {
		const { settings, since } = rule;
		const { kind } = settings;
		const add = (key: string, title: string, on: string, meeting?: Meeting) => {
			if (wasMade(rows, kind, key)) return;
			planned.push({
				kind,
				key,
				title,
				on,
				draftOn: settings.draft ? plusDays(on, -settings.draft) : null,
				passed:
					on <= since && !(meeting?.approvedOn && meeting.approvedOn > since),
				meeting,
				rule,
				row: rows.find((row) => row.kind === kind && row.key === key),
			});
		};
		if (settings.kind === "meeting") {
			if (settings.days)
				for (const meeting of ahead)
					if (meeting.approvedAt)
						add(
							meeting.id,
							meeting.title,
							plusDays(meeting.day, -settings.days),
							meeting,
						);
					else waiting.push(`${meeting.title} is not approved yet.`);
			continue;
		}
		const title = (year: string) =>
			fillIn(settings.title || defaultTitle, { year });
		if (settings.on) {
			const now = Number(today.slice(0, 4));
			const { on } = settings;
			const days = [now - 1, now, now + 1, now + 2].map((year) => ({
				year: String(year),
				on: inYear(year, on),
			}));
			// Of the days that went by while nothing ran, only the last one counts.
			const last = days.filter((one) => one.on <= today).length - 1;
			const next = days
				.slice(Math.max(0, last))
				.find((one) => one.on > since && !wasMade(rows, "update", one.year));
			if (next) add(next.year, title(next.year), next.on);
		} else if (settings.days) {
			const annual = ahead.filter((meeting) => meeting.kind === "annual");
			const meeting = annual.find(
				(one) =>
					one.approvedAt && !wasMade(rows, "update", one.day.slice(0, 4)),
			);
			if (meeting) {
				const year = meeting.day.slice(0, 4);
				add(year, title(year), plusDays(meeting.day, -settings.days), meeting);
			} else
				waiting.push(
					annual.some((one) => !one.approvedAt)
						? "The annual meeting is not approved yet."
						: `${mailingKinds.update}: waits for the next annual meeting.`,
				);
		}
	}
	planned.sort((a, b) => a.on.localeCompare(b.on));
	return { planned, waiting: [...new Set(waiting)] };
}

const open = (
	channel: "email" | "postal",
	address: SQL | typeof people.email,
) =>
	sql<boolean>`exists(select 1 from ${issues} where ${issues.personId}=${people.id} and ${issues.channel}=${channel} and ${issues.address}=${address} and ${issues.resolvedAt} is null)`;
type Piece = {
	propertyId: string;
	home: string;
	personId: string;
	revision: number;
	names: string[];
	address: string | null;
};
/** Who gets it how, in mailing order. Each person's own choice decides. */
async function recipients(
	tx: Tx,
	allowed: SQL<boolean>,
	post: MailingSettings["post"],
) {
	const at = postalAddress({ about: properties.id });
	const rows = await tx
		.select({
			propertyId: properties.id,
			street: properties.streetAddress,
			personId: people.id,
			revision: people.revision,
			name: people.name,
			email: people.email,
			address: at,
			chose: sql<boolean>`coalesce(${choices.emailNotice} and not ${choices.postal},false)`,
			bounced: open("email", people.email),
			returned: open("postal", at),
		})
		.from(properties)
		.leftJoin(
			links,
			and(
				eq(links.propertyId, properties.id),
				eq(links.role, "owner"),
				currentLink,
			),
		)
		.leftJoin(people, eq(people.id, links.personId))
		.leftJoin(choices, currentChoice)
		.where(and(allowed, eq(properties.status, "active")))
		.orderBy(properties.id, links.startsOn, people.name, links.id);
	const owners = sortHomes(rows, (row) => row.street).map((row) => ({
		...row,
		home: recordedAddress(row.street),
		reached: !!(row.chose && row.email && !row.bounced),
	}));
	const emails = new Map<
		string,
		{ personId: string; revision: number; email: string }
	>();
	const pieces = new Map<string, Piece>();
	for (const row of owners) {
		const { personId, revision, name } = row;
		if (!personId || revision === null || name === null) continue;
		if (row.reached && row.email)
			emails.set(personId, { personId, revision, email: row.email });
		if (post !== "all" && row.reached) continue;
		const address = row.returned ? null : row.address;
		// Owners at one address share what comes for the home.
		const key = `${row.propertyId}/${address?.toLowerCase().replace(/\s+/g, " ") ?? personId}`;
		const piece = pieces.get(key);
		if (piece) piece.names.push(name);
		else
			pieces.set(key, {
				propertyId: row.propertyId,
				home: row.home,
				personId,
				revision,
				names: [name],
				address,
			});
	}
	return {
		emails: [...emails.values()],
		pieces: [...pieces.values()],
		ownerless: owners.flatMap((row) => (row.personId ? [] : [row.home])),
	};
}
const addressed = ({ names, address }: Piece) =>
	[
		names.length > 2
			? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
			: names.join(" and "),
		...(address ?? "").split("\n").map((line) => line.trim()),
	].filter(Boolean);

function meetingFacts(
	{ startsAt, location, remoteUrl }: Meeting,
	zone: string,
) {
	const write = (options: Intl.DateTimeFormatOptions) =>
		startsAt.toLocaleString("en-US", { timeZone: zone, ...options });
	return {
		date: write({ dateStyle: "full" }),
		time: write({ timeStyle: "short" }),
		// Anybody can read a card on its way, so the link itself is not on it.
		place: [
			location.trim(),
			remoteUrl &&
				(location.trim()
					? "Or online, with the link in your account"
					: "Online, with the link in your account"),
		]
			.filter(Boolean)
			.join("\n"),
	};
}
/** The days of the chosen period as of today. */
export function periodOf(period: Period, today: string, fiscal: FiscalEnd) {
	const now = fiscalYear(today, fiscal);
	const to = monthEnd(today, -1);
	if (period === "this-year" && to >= now.startsOn)
		return { from: now.startsOn, to };
	// In its first month this year has no full month yet.
	const last = fiscalYear(plusDays(now.startsOn, -1), fiscal);
	return { from: last.startsOn, to: last.endsOn };
}
const requests: Record<
	Enclosure,
	{ report: "balance" | "income"; compare?: "budget" }
> = {
	balance: { report: "balance" },
	income: { report: "income" },
	budget: { report: "income", compare: "budget" },
};

type Content = {
	title: string;
	text: string;
	facts: string[];
	statements: Statement[];
};
/** What it says, as of now. */
async function write(
	tx: Tx,
	planned: Pick<Planned, "kind" | "key" | "meeting" | "rule">,
	text: string | null,
	sender: Sender,
): Promise<Content> {
	const { rule, meeting } = planned;
	const { settings } = rule;
	const own = text || settings.text || defaultTexts[settings.kind];
	if (settings.kind === "meeting") {
		ensure(meeting);
		const facts = meetingFacts(meeting, sender.zone);
		return {
			title: meeting.title,
			text: fillIn(own, {
				...facts,
				association: sender.name,
				meeting: meeting.title,
			}),
			facts: [facts.date, facts.time, facts.place].filter(Boolean),
			statements: [],
		};
	}
	const range = periodOf(settings.period ?? "last-year", sender.today, sender);
	const statements: Statement[] = [];
	for (const one of settings.statements)
		statements.push(
			await ownerStatement(
				tx,
				permittedFor(ruleActor(rule), "accounting.view"),
				{ ...range, ...requests[one] },
			),
		);
	const values = {
		association: sender.name,
		year: planned.key,
		period: periodText(range.from, range.to),
		date: longDay(sender.today),
	};
	return {
		title: fillIn(settings.title || defaultTitle, values),
		text: fillIn(own, values),
		facts: [longDay(sender.today)],
		statements,
	};
}
async function printed(
	settings: MailingSettings,
	content: Content,
	to: string[][],
	sender: Sender,
) {
	const from = [sender.name, ...sender.from];
	const place = placeOf(settings);
	if (settings.kind === "meeting")
		return renderCards(
			{ ...content, association: sender.name, from },
			to,
			settings.size ?? "6x4.25",
			place,
		);
	return renderEnclosed(
		to.map((lines): Letter => letterOf(content, from, lines)),
		content.statements,
		zonedFormat(sender.zone).format(new Date()),
		{ place, duplex: settings.duplex },
	);
}
const letterOf = (content: Content, from: string[], to: string[]): Letter => ({
	from,
	to,
	title: content.title,
	facts: content.facts,
	blocks: [{ text: content.text }],
});

/** Everybody who may send announcements, or those of them whom the rule names. */
async function tell(
	tx: Tx,
	people: string[],
	title: string,
	body: string,
	send: Notify,
) {
	const { rows } = await tx.execute<{ id: string; email: boolean }>(
		sql`select h.id, ${wants(sql`h.id`, "mailing.print", "email")} as email from ${holders("announcements.send")} h
 where ${enrolled(sql`h.id`)} and ${wants(sql`h.id`, "mailing.print", "app")} order by 1`,
	);
	const named = rows.filter((row) => people.includes(row.id));
	for (const { id, email } of named.length ? named : rows)
		await send(
			tx,
			{
				recipientId: id,
				type: "mailing.print",
				title,
				body: [
					body,
					`Open the mailings: ${env.APP_BASE_URL.replace(/\/$/, "")}/app/announcements?view=mailings`,
				].join("\n\n"),
			},
			email ? ["email"] : [],
		);
}
const askToPrint = (
	tx: Tx,
	{ settings }: Rule,
	title: string,
	count: number,
	send: Notify,
) => {
	const what = settings.kind === "meeting" ? "postcard" : "letter";
	return tell(
		tx,
		settings.people,
		`${count} ${what}${count === 1 ? "" : "s"} to print and mail: ${title}`.slice(
			0,
			200,
		),
		"They are in one file, in mailing order. Record the day you mailed them.",
		send,
	);
};

type Tools = { send?: Notify; files?: typeof mailingFiles };
type By = { actor: Actor; reason: string } | null;
const digest = (bytes: Uint8Array) =>
	createHash("sha256").update(bytes).digest("hex");
/** Makes one mailing, once. A second run finds it and does nothing. */
async function make(
	tx: Tx,
	planned: Planned,
	by: By,
	{ send = notify, files = mailingFiles }: Tools = {},
	corrects?: Mailing,
) {
	const { rule, kind, key, meeting } = planned;
	const { settings } = rule;
	const actor = ruleActor(rule);
	const allowed = permittedFor(actor, "announcements.send");
	const sender = await settingsOf(tx, allowed);
	const issue = (corrects?.issue ?? 0) + 1;
	await tx
		.insert(mailings)
		.values({
			kind,
			key,
			issue,
			revision: rule.revision,
			state: "draft",
			title: planned.title,
			meetingId: meeting?.id,
		})
		.onConflictDoNothing();
	// Two runs at once meet here, and the second finds it made.
	const [row] = await tx
		.select()
		.from(mailings)
		.where(
			and(
				allowed,
				eq(mailings.kind, kind),
				eq(mailings.key, key),
				eq(mailings.issue, issue),
			),
		)
		.for("update");
	ensure(row);
	if (row.state !== "draft") return null;
	const content = await write(tx, planned, row.text, sender);
	if (corrects) content.title = `Corrected: ${content.title}`;
	const { emails, pieces, ownerless } = await recipients(
		tx,
		allowed,
		settings.post,
	);
	const print = pieces.filter((piece) => piece.address);
	const store = async (bytes: Uint8Array) => {
		const fileKey = files.createKey("mailings");
		await files.putObject(fileKey, bytes);
		return { key: fileKey, hash: digest(bytes) };
	};
	const pack = print.length
		? await store(
				await printed(settings, content, print.map(addressed), sender),
			)
		: undefined;
	const file =
		kind === "update" && emails.length
			? await store(
					await renderEnclosed(
						[letterOf(content, [sender.name, ...sender.from], [])],
						content.statements,
						zonedFormat(sender.zone).format(new Date()),
					),
				)
			: undefined;
	const now = new Date();
	const [notice] = await tx
		.insert(notices)
		.values({
			kind: "official",
			title: content.title.slice(0, 180),
			body:
				kind === "meeting"
					? [content.facts.join("\n"), content.text]
							.filter(Boolean)
							.join("\n\n")
					: content.text,
			audience: "owners",
			pinned: false,
			urgent: false,
			startsAt: now,
			expiresAt:
				kind === "meeting" && meeting
					? meeting.startsAt
					: new Date(now.getTime() + 365 * 86400000),
			channels: ["portal", "email", "post"],
			meetingId: kind === "meeting" ? meeting?.id : null,
			meetingRevision: kind === "meeting" ? meeting?.revision : null,
			createdBy: by?.actor.userId ?? rule.actorId,
			approvedBy: by?.actor.userId ?? rule.actorId,
			officeId: by ? by.actor.officeId : rule.officeId,
			approvedAt: now,
			plannedAt: now,
			ruleRevision: rule.revision,
		})
		.returning({ id: notices.id });
	const all = [
		...emails.map(({ personId, revision }) => ({
			personId,
			revision,
			status: "queued" as const,
			reason: "Awaiting delivery",
		})),
		...pieces.map(({ personId, propertyId, revision, address }) => ({
			personId,
			propertyId,
			revision,
			...(address
				? { status: "postal" as const, reason: "To be posted" }
				: { status: "held" as const, reason: "No usable mailing address" }),
		})),
	];
	if (all.length)
		await tx
			.insert(deliveries)
			.values(all.map((one) => ({ ...one, noticeId: notice.id })));
	if (corrects?.noticeId)
		await tx
			.update(notices)
			.set({ withdrawnAt: now, withdrawnBy: by?.actor.userId })
			.where(
				and(eq(notices.id, corrects.noticeId), isNull(notices.withdrawnAt)),
			);
	await tx
		.update(mailings)
		.set({
			state: "made",
			title: content.title,
			revision: rule.revision,
			noticeId: notice.id,
			madeOn: sender.today,
			startsAt: kind === "meeting" ? meeting?.startsAt : null,
			place: kind === "meeting" ? meeting?.location : null,
			actorId: by?.actor.userId,
			officeId: by?.actor.officeId,
			reason: by?.reason,
			packKey: pack?.key,
			packHash: pack?.hash,
			fileKey: file?.key,
			fileHash: file?.hash,
			ownerless,
			askedOn: pack ? sender.today : null,
		})
		.where(eq(mailings.id, row.id));
	await log(tx, by?.actor ?? actor, row.id, kind, {
		revision: rule.revision,
		email: emails.length,
		print: print.length,
	});
	if (print.length)
		await askToPrint(tx, rule, content.title, print.length, send);
	return row.id;
}

/** Runs what the rules ask for today. With nothing set, nothing happens. */
export async function runMailings(database: Database = db, tools: Tools = {}) {
	const made: string[] = [];
	const current = await newest(database);
	if (!current.length) return made;
	const due = await database.transaction(async (tx) => {
		const allowed = permittedFor(ruleActor(current[0]), "announcements.send");
		const { today } = await settingsOf(tx, allowed);
		const { planned } = await plan(tx, allowed, today);
		for (const one of planned)
			if (!one.passed && !one.row && one.on > today && one.draftOn)
				if (one.draftOn <= today) await draft(tx, one, tools.send);
		return planned.filter((one) => !one.passed && one.on <= today);
	});
	// One that fails does not keep the others.
	let problem: unknown;
	for (const one of due)
		try {
			const id = await database.transaction((tx) => make(tx, one, null, tools));
			if (id) made.push(id);
		} catch (error) {
			problem ??= error;
		}
	await remindToPrint(database, current, tools.send);
	if (problem) throw problem;
	return made;
}
/** Puts the text there to check. If nobody changes it, it goes as it is. */
async function draft(tx: Tx, planned: Planned, send: Notify = notify) {
	const { rule, kind, key, title, meeting, on } = planned;
	const [row] = await tx
		.insert(mailings)
		.values({
			kind,
			key,
			revision: rule.revision,
			state: "draft",
			title,
			meetingId: meeting?.id,
		})
		.onConflictDoNothing()
		.returning();
	if (!row) return;
	await log(tx, ruleActor(rule), row.id, "draft", { on });
	await tell(
		tx,
		rule.settings.people,
		`Text to check by ${longDay(on)}: ${title}`.slice(0, 200),
		`It goes out on ${longDay(on)} by itself. Change the text before then if you want to.`,
		send,
	);
}
/** Asks again for a pack that nobody recorded as mailed. */
async function remindToPrint(
	database: Database,
	current: Rule[],
	send: Notify = notify,
) {
	for (const rule of current) {
		const { again, kind } = rule.settings;
		if (!again) continue;
		await database.transaction(async (tx) => {
			const allowed = permittedFor(ruleActor(rule), "announcements.send");
			const { today } = await settingsOf(tx, allowed);
			const waiting = await tx
				.update(mailings)
				.set({ askedOn: today })
				.where(
					and(
						allowed,
						eq(mailings.kind, kind),
						isNull(mailings.mailedOn),
						lte(mailings.askedOn, plusDays(today, -again)),
						// After the meeting the notice is of no use to anybody.
						sql`(${mailings.startsAt} is null or ${mailings.startsAt}>statement_timestamp())`,
						sql`exists(select 1 from ${notices} where ${notices.id}=${mailings.noticeId} and ${notices.withdrawnAt} is null)`,
					),
				)
				.returning();
			for (const row of waiting) {
				const count = await tx.$count(
					deliveries,
					and(
						eq(deliveries.noticeId, row.noticeId ?? ""),
						eq(deliveries.status, "postal"),
					),
				);
				if (count) await askToPrint(tx, rule, row.title, count, send);
			}
		});
	}
}

export async function readMailings(a: Actor, database: Database = db) {
	return database.transaction(
		async (tx) => {
			const allowed = sees(a);
			const sender = await settingsOf(tx, allowed);
			const [access] = await tx
				.select({
					publish: publishes(a),
					manage: sql<boolean>`(${can(a, "announcements.manage")} or ${publishes(a)})`,
					send: can(a, "announcements.send"),
					books: can(a, "accounting.view"),
				})
				.from(sql`(values(1)) as check_access`);
			const current = await newest(tx);
			const { planned, waiting } = await plan(tx, allowed, sender.today);
			const next = [];
			for (const one of planned) {
				const { emails, pieces, ownerless } = await recipients(
					tx,
					allowed,
					one.rule.settings.post,
				);
				const { settings } = one.rule;
				next.push({
					kind: one.kind,
					key: one.key,
					title: one.title,
					on: one.on,
					draftOn: one.draftOn,
					passed: one.passed,
					drafted: !!one.row,
					changed: !!one.row?.text,
					text: one.row?.text || settings.text || defaultTexts[settings.kind],
					meeting: one.kind === "meeting" ? (one.meeting?.id ?? null) : null,
					email: emails.length,
					held: (
						await withheldAmong(
							tx,
							emails.map((row) => row.email),
						)
					).length,
					print: pieces.filter((piece) => piece.address).length,
					unreachable: pieces.filter((piece) => !piece.address).length,
					ownerless,
				});
			}
			const count = (...states: string[]) =>
				sql<number>`(select count(*)::int from notice_delivery sent where sent.notice_id="mailing"."notice_id" and sent.status=any(${sql.param(states)}::text[]))`;
			const made = await tx
				.select({
					id: mailings.id,
					kind: mailings.kind,
					state: mailings.state,
					title: mailings.title,
					madeOn: mailings.madeOn,
					reason: mailings.reason,
					by: sql<
						string | null
					>`coalesce((select o.title from office o where o.id="mailing"."office_id"),(select u.name from "user" u where u.id="mailing"."actor_id"))`,
					noticeId: mailings.noticeId,
					pack: sql<boolean>`${mailings.packKey} is not null`,
					file: sql<boolean>`${mailings.fileKey} is not null`,
					ownerless: mailings.ownerless,
					mailedOn: mailings.mailedOn,
					mailedBy: sql<
						string | null
					>`(select u.name from "user" u where u.id="mailing"."mailed_by")`,
					createdOn: dayOf(mailings.createdAt),
					emailed: count("sent"),
					waiting: count("queued", "sending"),
					held: count("restricted"),
					print: count("postal"),
					mailed: count("mailed"),
					failed: count("failed", "uncertain", "held"),
					withdrawn: sql<boolean>`exists(select 1 from announcement n where n.id="mailing"."notice_id" and n.withdrawn_at is not null)`,
					// The meeting is on another day or at another place than it said.
					changed: sql<
						"moved" | "cancelled" | null
					>`(select case when m.cancelled_at is not null then 'cancelled' when m.starts_at<>"mailing"."starts_at" or m.location<>"mailing"."place" then 'moved' end
 from meeting m where m.id="mailing"."meeting_id" and "mailing"."kind"='meeting' and m.starts_at>statement_timestamp()
 and not exists(select 1 from mailing later where later.kind='meeting' and later.key="mailing"."key" and later.issue>"mailing"."issue"))`,
				})
				.from(mailings)
				.where(and(allowed, inArray(mailings.state, ["made", "skipped"])))
				.orderBy(desc(mailings.createdAt))
				.limit(200);
			const ruleOf = <K extends MailingKind>(kind: K) => {
				const rule = current.find((one) => one.kind === kind);
				return {
					revision: rule?.revision ?? 0,
					settings: (rule?.settings ?? noMailing[kind]) as SettingsOf<K>,
				};
			};
			return {
				access: { ...access, today: sender.today },
				// What the sender on the paper is made of.
				from: !!sender.from.length,
				rules: { meeting: ruleOf("meeting"), update: ruleOf("update") },
				senders: (
					await tx.execute<{ id: string; name: string }>(
						sql`select u.id,u.name from "user" u where u.id in ${holders("announcements.send")} and ${allowed} and u.closed_at is null order by 2,1`,
					)
				).rows,
				next,
				waiting,
				made,
			};
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}

export async function changeMailing(
	a: Actor,
	input: MailingAction,
	database: Database = db,
	tools: Tools = {},
) {
	return database.transaction(async (tx) => {
		if (input.action === "settings") {
			const { settings } = input;
			const discloses =
				settings.kind === "update" && settings.statements.length > 0;
			const allowed = discloses
				? sql<boolean>`(${publishes(a)} and ${can(a, "accounting.view")})`
				: publishes(a);
			const { today } = await settingsOf(tx, allowed, true);
			const before = (await newest(tx)).find(
				(rule) => rule.kind === settings.kind,
			);
			ensure(
				(before?.revision ?? 0) === input.revision,
				"Somebody else changed these settings. Refresh and try again.",
			);
			const day = (one?: MailingSettings) =>
				one && [one.days, one.kind === "update" ? one.on : null].join();
			const [row] = await tx
				.insert(rules)
				.values({
					kind: settings.kind,
					settings,
					since:
						before && day(before.settings) === day(settings)
							? before.since
							: today,
					actorId: a.userId,
					officeId: a.officeId,
				})
				.returning();
			await appendAuditEvent(tx, {
				...auditedBy(a, { kind: settings.kind, on: isOn(settings) }),
				subject: createAuditSubject("mailing_rule", String(row.revision)),
				action: "mailing.settings",
			});
			return "Saved.";
		}
		if (input.action === "mailed") {
			const allowed = can(a, "announcements.send");
			const { today } = await settingsOf(tx, allowed);
			const [row] = await tx
				.select()
				.from(mailings)
				.where(and(allowed, eq(mailings.id, input.id)))
				.for("update");
			ensure(
				row?.packKey && row.madeOn && row.noticeId && !row.mailedOn,
				"This is already recorded, or there is nothing to mail.",
			);
			ensure(
				input.on >= row.madeOn && input.on <= today,
				`Choose a day from ${row.madeOn} through today.`,
			);
			await tx
				.update(mailings)
				.set({ mailedOn: input.on, mailedBy: a.userId })
				.where(eq(mailings.id, row.id));
			const { rowCount } = await tx
				.update(deliveries)
				.set({
					status: "mailed",
					reason: `Posted on ${input.on}`,
					mailedBy: a.userId,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(deliveries.noticeId, row.noticeId),
						eq(deliveries.status, "postal"),
					),
				);
			await log(tx, a, row.id, "mailed", { on: input.on, count: rowCount });
			return `${rowCount} recorded as mailed.`;
		}
		if (input.action === "text") {
			const allowed = sql<boolean>`(${can(a, "announcements.manage")} or ${publishes(a)})`;
			const one = await nextOf(tx, allowed, input);
			ensure(
				input.text.length <= textLimit[one.kind],
				`Keep the text within ${textLimit[one.kind]} characters.`,
			);
			const [row] = await tx
				.insert(mailings)
				.values({
					kind: one.kind,
					key: one.key,
					revision: one.rule.revision,
					state: "draft",
					title: one.title,
					meetingId: one.meeting?.id,
					text: input.text || null,
					textBy: a.userId,
				})
				.onConflictDoUpdate({
					target: [mailings.kind, mailings.key, mailings.issue],
					set: { text: input.text || null, textBy: a.userId },
					setWhere: eq(mailings.state, "draft"),
				})
				.returning();
			ensure(row, "It went out in the meantime.");
			await log(tx, a, row.id, "text");
			return "Saved.";
		}
		const allowed = publishes(a);
		if (input.action === "resume") {
			const [row] = await tx
				.delete(mailings)
				.where(
					and(
						allowed,
						eq(mailings.id, input.id),
						eq(mailings.state, "skipped"),
					),
				)
				.returning();
			ensure(row);
			await log(tx, a, row.id, "resume");
			return "Not skipped any more.";
		}
		if (input.action === "correct") {
			const [row] = await tx
				.select()
				.from(mailings)
				.where(
					and(
						allowed,
						eq(mailings.id, input.id),
						eq(mailings.kind, "meeting"),
						eq(mailings.state, "made"),
					),
				)
				.for("update");
			const meeting = (await meetingsAhead(tx, allowed)).find(
				(one) => one.id === row?.key,
			);
			const rule = (await newest(tx)).find((one) => one.kind === "meeting");
			ensure(row && rule);
			ensure(
				meeting?.approvedAt,
				"Approve the meeting with its changes first.",
			);
			ensure(
				+meeting.startsAt !== +(row.startsAt ?? 0) ||
					meeting.location !== row.place,
				"Day, time and place are what the notice says.",
			);
			const made = await make(
				tx,
				{
					kind: "meeting",
					key: row.key,
					title: meeting.title,
					on: meeting.day,
					draftOn: null,
					passed: false,
					meeting,
					rule,
				},
				{ actor: a, reason: input.reason },
				tools,
				row,
			);
			ensure(made, "A corrected notice is already made.");
			return "Corrected notice made.";
		}
		const one = await nextOf(tx, allowed, input);
		if (input.action === "run") {
			ensure(
				await make(tx, one, { actor: a, reason: input.reason }, tools),
				"It went out in the meantime.",
			);
			return `${mailingKinds[one.kind]} made. It does not go out again on its day.`;
		}
		const skipped = {
			state: "skipped" as const,
			actorId: a.userId,
			officeId: a.officeId,
			reason: input.reason,
		};
		const [row] = await tx
			.insert(mailings)
			.values({
				kind: one.kind,
				key: one.key,
				revision: one.rule.revision,
				title: one.title,
				meetingId: one.meeting?.id,
				...skipped,
			})
			.onConflictDoUpdate({
				target: [mailings.kind, mailings.key, mailings.issue],
				set: skipped,
				setWhere: eq(mailings.state, "draft"),
			})
			.returning();
		ensure(row, "It went out in the meantime.");
		await log(tx, a, row.id, "skip");
		return "Skipped.";
	});
}
/** One that is still ahead, as the page showed it. */
async function nextOf(
	tx: Tx,
	allowed: SQL<boolean>,
	{ kind, key }: { kind: MailingKind; key: string },
) {
	const { today } = await settingsOf(tx, allowed);
	const one = (await plan(tx, allowed, today)).planned.find(
		(row) => row.kind === kind && row.key === key,
	);
	ensure(one, "The next one changed. Refresh and try again.");
	return one;
}

/** The print pack or the email attachment of a mailing, as it was made. */
export async function mailingFile(
	database: Database,
	a: Actor,
	noticeId: string,
	which: "pack" | "file",
	files = mailingFiles,
) {
	const [row] = await database
		.select({
			key: which === "pack" ? mailings.packKey : mailings.fileKey,
			hash: which === "pack" ? mailings.packHash : mailings.fileHash,
		})
		.from(mailings)
		.where(and(can(a, "announcements.send"), eq(mailings.noticeId, noticeId)));
	return row?.key ? stored(row.key, row.hash, files) : null;
}
/** Reads a file of a mailing, and refuses one that is not what was made. */
export async function stored(
	key: string,
	hash: string | null,
	files = mailingFiles,
) {
	const { body } = await files.getObject(key);
	try {
		const chunks: Buffer[] = [];
		for await (const part of body) chunks.push(part);
		const bytes = Buffer.concat(chunks);
		ensure(digest(bytes) === hash);
		return bytes;
	} finally {
		body.destroy();
	}
}
/** What the next one would look like for its first home. */
export async function previewMailing(
	database: Database,
	a: Actor,
	kind: MailingKind,
	key?: string,
) {
	return database.transaction(
		async (tx) => {
			const allowed = can(a, "announcements.send");
			const sender = await settingsOf(tx, allowed);
			const { planned } = await plan(tx, allowed, sender.today);
			const one = planned.find(
				(row) => row.kind === kind && (!key || row.key === key),
			);
			ensure(one);
			const { pieces } = await recipients(tx, allowed, "all");
			const first = pieces.find((piece) => piece.address);
			return printed(
				one.rule.settings,
				await write(tx, one, one.row?.text ?? null, sender),
				[first ? addressed(first) : ["Name", "Address"]],
				sender,
			);
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}
