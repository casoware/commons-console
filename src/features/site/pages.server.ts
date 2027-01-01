import {
	documentPlainText,
	textToDocument,
	validateEditorDocument,
} from "@formless63/editor-core";
import {
	and,
	desc,
	eq,
	inArray,
	isNotNull,
	isNull,
	ne,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import { association, user } from "#/db/schema";
import {
	type Actor,
	can,
	publicSiteEnabled,
	under,
} from "#/features/access/access.server";
import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { PublicError } from "#/lib/public-error";
import { feed } from "../communications/notices.server";
import { categories } from "../documents/input";
import { listLibrary } from "../documents/publications.server";
import { calendar } from "../meetings/meetings.server";
import { excerpt } from "./excerpt";
import {
	type Button,
	change,
	defaultLayout,
	defaultPages,
	type Layout,
	layoutContent,
	type Page,
	type PageContent,
	pageContent,
	pagePaths,
	type Section,
} from "./pages";
import { siteImages as images, siteRevisions as r } from "./schema";
import { type Database, published } from "./site.server";

export class SiteRefusal extends PublicError {}
function ensure(ok: unknown, message: string): asserts ok {
	if (!ok) throw new SiteRefusal(message);
}
const editor = (actor: Actor) => can(actor, "site.publish");
const newest = (alias: string) =>
	sql.raw(`${alias}.published_at is not null and not exists(select 1 from site_revision newer
 where newer.page=${alias}.page and newer.revision>${alias}.revision and newer.published_at is not null)`);
// A page the published menu turned off.
const off = (page: SQLWrapper) => sql`exists(select 1 from site_revision menu
 where menu.page='layout' and ${newest("menu")}
 and jsonb_path_exists(menu.content,'$.pages[*] ? (@.page == $page && @.on == false)',jsonb_build_object('page',${page})))`;
// What a visitor may read: the published version of a page that is on, while
// the public site is open.
export const visitorPage = sql<boolean>`(${publicSiteEnabled()} and ${newest("site_revision")} and not ${off(r.page)})`;

const plain = (value: string, length: number) =>
	excerpt(documentPlainText(textToDocument(value)), length);
// Dates become text here, in the association's time zone. Formatting them in
// the browser gives another result than the server did, and React then throws
// the page away and draws it again.
const write = (
	value: Date,
	timeZone: string,
	options: Intl.DateTimeFormatOptions,
) =>
	new Intl.DateTimeFormat("en-US", { timeZone, ...options })
		.format(value)
		.replaceAll("\u202f", " ");
const day = (value: Date, zone: string) =>
	write(value, zone, { dateStyle: "long" });
function meetingTime(from: Date, to: Date, zone: string) {
	const time = { hour: "numeric", minute: "2-digit" } as const;
	const sameDay = day(from, zone) === day(to, zone);
	return {
		month: write(from, zone, { month: "short" }),
		date: write(from, zone, { day: "numeric" }),
		when: `${write(from, zone, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}, ${write(from, zone, time)} to ${
			sameDay ? "" : `${day(to, zone)}, `
		}${write(to, zone, { ...time, timeZoneName: "short" })}`,
	};
}
const categoryNames: Record<(typeof categories)[number], string> = {
	rules: "Rules and governing documents",
	policies: "Policies and guidelines",
	minutes: "Meeting minutes",
	budgets: "Budgets",
	insurance: "Insurance",
	contracts: "Contracts",
	forms: "Printable forms",
	other: "Other documents",
};

async function frame(db: Database) {
	const [identity] = await db
		.select({
			name: association.displayName,
			legal: association.legalName,
			logo: sql<boolean>`${association.logoKey} is not null`,
			address: association.contactAddress,
			email: association.contactEmail,
			zone: association.timezone,
		})
		.from(association)
		.where(and(publicSiteEnabled(), isNotNull(association.acceptedAt)));
	return (
		identity ?? {
			name: null,
			legal: null,
			logo: false,
			address: null,
			email: null,
			zone: "America/New_York",
		}
	);
}
type Identity = Awaited<ReturnType<typeof frame>>;
type Posts = Awaited<ReturnType<typeof published>>["entries"];
type Notices = Awaited<ReturnType<typeof feed>>;

// The name documents carry, and the shorter one an editor may give headers.
const fullName = (identity: { name: string | null; legal: string | null }) =>
	identity.name || identity.legal;
const communityName = (
	layout: Layout,
	identity: { name: string | null; legal: string | null },
) => layout.name || fullName(identity);

function shellOf(
	identity: Identity,
	layout: Layout,
	posts: Posts,
	notices: Notices,
) {
	const { zone } = identity;
	return {
		name: communityName(layout, identity),
		// The footer keeps the full name.
		fullName: fullName(identity),
		logo: identity.logo,
		menu: layout.pages
			.filter((row) => row.on)
			.map((row) => ({
				page: row.page,
				label: row.label,
				path: pagePaths[row.page],
			})),
		footer: {
			text: layout.footer.text,
			address: layout.footer.address ? identity.address : null,
			email: layout.footer.email ? identity.email : null,
		},
		alerts: [
			...notices
				.filter((row) => row.urgent)
				.map((row) => ({ ...row, until: row.expiresAt as Date | null })),
			...posts
				.filter((row) => row.section === "urgent")
				.map((row) => ({ ...row, until: row.endsAt })),
		].map(({ id, title, body, until }) => ({
			id,
			title,
			body,
			until:
				until &&
				write(until, zone, { dateStyle: "medium", timeStyle: "short" }),
		})),
	};
}
export type Shell = ReturnType<typeof shellOf>;

// Fills in the lists of a page. Every list comes from the query of its own
// feature, asked as a visitor, so a page can never show more than that.
async function fill(
	db: Database,
	content: PageContent,
	layout: Layout,
	identity: Identity,
	posts: Posts,
	notices: Notices,
	member = false,
) {
	const { zone } = identity;
	const forms = posts.filter((row) => row.section === "form");
	const pick = (key: string) =>
		forms.filter((row) => row.template === key || row.familyId === key);
	const shown = (page: Page) =>
		page === "home" || layout.pages.some((row) => row.page === page && row.on);
	const href = (target: Button["target"]) => {
		if (target === "sign-in") return "/sign-in";
		if (target === "records") return "/records";
		if (target.startsWith("page:")) {
			const page = target.slice(5) as Page;
			return shown(page) ? pagePaths[page] : null;
		}
		if (target.startsWith("form:")) {
			const form = pick(target.slice(5))[0];
			return form ? `/forms/${form.id}` : null;
		}
		return target;
	};
	// A button that leads to a closed form or a hidden page is left out.
	const link = <T extends { target: Button["target"] }>({
		target,
		...rest
	}: T) => {
		// Somebody who signed in already goes straight on.
		if (member && target === "sign-in")
			return [
				{
					...rest,
					...("label" in rest ? { label: "Member area" } : {}),
					href: "/app",
				},
			];
		const to = href(target);
		return to ? [{ ...rest, href: to }] : [];
	};
	const list = (section: string) =>
		posts
			.filter((row) => row.section === section)
			.map(({ id, title, body, email }) => ({ id, title, body, email }));
	const meetings = content.sections.some((row) => row.kind === "events")
		? await calendar(db, null)
		: [];
	const now = Date.now();
	async function section(row: Section) {
		switch (row.kind) {
			case "text":
				return { ...row, buttons: row.buttons.flatMap(link) };
			case "cards":
				return { ...row, cards: row.cards.flatMap(link) };
			case "photos":
				return row;
			case "news": {
				const news = [
					...notices
						.filter((item) => !item.urgent)
						.map((item) => ({ ...item, at: item.startsAt })),
					...posts
						.filter((item) => item.section === "news")
						.map((item) => ({
							...item,
							pinned: false,
							at: item.startsAt ?? item.publishedAt ?? new Date(0),
						})),
				].sort((a, b) => +b.pinned - +a.pinned || +b.at - +a.at);
				return {
					...row,
					more: news.length > row.count,
					items: news.slice(0, row.count).map((item) => ({
						id: item.id,
						title: item.title,
						date: day(item.at, zone),
						pinned: item.pinned,
						body: row.full ? item.body : plain(item.body, 180),
					})),
				};
			}
			case "events": {
				const items =
					row.when === "upcoming"
						? meetings.filter((item) => +item.endsAt > now)
						: meetings.filter((item) => +item.endsAt <= now).reverse();
				return {
					...row,
					more: items.length > row.count,
					items: items.slice(0, row.count).map((item) => ({
						id: item.id,
						title: item.title,
						...meetingTime(item.startsAt, item.endsAt, item.zone),
						location: item.location,
						remoteUrl: row.when === "upcoming" ? item.remoteUrl : null,
						agenda: item.agenda,
						file: item.fileName && {
							name: item.fileName,
							version: item.evidenceId,
						},
						minutes: item.minutes,
						decisions: item.minutes ? item.decisions : [],
					})),
				};
			}
			case "documents": {
				const chosen = row.categories.length ? row.categories : categories;
				const groups = [];
				for (const category of chosen) {
					const { rows, total } = await listLibrary(db, null, {
						page: 0,
						category,
					});
					if (rows.length)
						groups.push({
							category,
							name: categoryNames[category],
							more: total > Math.min(rows.length, row.count),
							items: rows.slice(0, row.count).map((item) => ({
								version: item.versionId,
								name: item.name.replace(/\.[a-z0-9]{1,5}$/i, ""),
								detail: [
									/\.([a-z0-9]{1,5})$/i.exec(item.name)?.[1].toUpperCase(),
									`${Math.ceil(item.byteCount / 1024)} KB`,
									day(new Date(item.createdAt), zone),
								]
									.filter(Boolean)
									.join(" · "),
							})),
						});
				}
				return { ...row, groups };
			}
			case "forms":
				return {
					...row,
					items: (row.forms.length ? row.forms.flatMap(pick) : forms).map(
						(item) => ({
							id: item.id,
							title: item.title,
							text: plain(item.body, 200),
							until:
								item.endsAt &&
								write(item.endsAt, zone, {
									dateStyle: "medium",
									timeStyle: "short",
								}),
						}),
					),
				};
			case "contact":
				return {
					...row,
					address: row.address ? identity.address : null,
					email: row.email ? identity.email : null,
					people: row.people ? list("contact") : [],
				};
			case "questions":
				return { ...row, items: list("faq") };
			case "closing":
				return { ...row, items: list("closing") };
		}
	}
	return {
		title: content.title,
		intro: content.intro,
		picture: content.picture,
		buttons: content.buttons.flatMap(link),
		sections: await Promise.all(content.sections.map(section)),
	};
}
export type FilledPage = Awaited<ReturnType<typeof fill>>;
export type FilledSection = FilledPage["sections"][number];

async function readLayout(db: Database) {
	const [row] = await db
		.select({ content: r.content })
		.from(r)
		.where(and(eq(r.page, "layout"), visitorPage));
	// A version saved before a setting existed takes its default.
	return row ? { ...defaultLayout, ...(row.content as Layout) } : defaultLayout;
}
// The name in headers and tab titles. Sign-in shows it too, so it is read
// whether or not the public site is open.
export async function readName(db: Database) {
	const [identity] = await db
		.select({
			name: association.displayName,
			legal: association.legalName,
		})
		.from(association)
		.where(isNotNull(association.acceptedAt));
	if (!identity) return "";
	const [row] = await db
		.select({ content: r.content })
		.from(r)
		.where(and(eq(r.page, "layout"), newest("site_revision")));
	const layout = { ...defaultLayout, ...(row?.content as Layout | undefined) };
	return communityName(layout, identity) ?? "";
}
// The header, menu, alerts and footer every public page shares, or null while
// the public site is closed.
export async function readShell(db: Database) {
	const [site] = await db
		.select({ open: publicSiteEnabled() })
		.from(sql`(values(1)) as site`);
	if (!site.open) return null;
	const layout = await readLayout(db);
	const identity = await frame(db);
	const { entries } = await published(db);
	const notices = await feed(db, null);
	return shellOf(identity, layout, entries, notices);
}
export async function readPage(db: Database, page: Page, member = false) {
	const [site] = await db
		.select({ open: publicSiteEnabled() })
		.from(sql`(values(1)) as site`);
	if (!site.open) return null;
	const [row] = await db
		.select({ content: r.content })
		.from(r)
		.where(and(eq(r.page, page), visitorPage));
	const layout = await readLayout(db);
	const identity = await frame(db);
	const { entries } = await published(db);
	const notices = await feed(db, null);
	const shell = shellOf(identity, layout, entries, notices);
	if (page !== "home" && !shell.menu.some((item) => item.page === page))
		return { shell, page: null };
	return {
		shell,
		page: await fill(
			db,
			row ? (row.content as PageContent) : defaultPages[page],
			layout,
			identity,
			entries,
			notices,
			member,
		),
	};
}

async function allowed(db: Database, actor: Actor) {
	const [row] = await db
		.select({ ok: editor(actor) })
		.from(sql`(values(1)) as check_access`);
	ensure(row.ok, "You can no longer edit the website.");
}
// The editor shows a draft with the lists visitors would get.
export async function preview(
	db: Database,
	actor: Actor,
	input: { content: unknown; layout: unknown },
) {
	await allowed(db, actor);
	const content = pageContent.parse(input.content);
	const layout = layoutContent.parse(input.layout);
	const identity = await frame(db);
	const { entries } = await published(db);
	const notices = await feed(db, null);
	return {
		shell: shellOf(identity, layout, entries, notices),
		page: await fill(db, content, layout, identity, entries, notices),
	};
}
export async function readEditor(db: Database, actor: Actor) {
	await allowed(db, actor);
	const revisions = await db
		.select({
			id: r.id,
			page: r.page,
			revision: r.revision,
			content: r.content,
			createdAt: r.createdAt,
			publishedAt: r.publishedAt,
			author: user.name,
		})
		.from(r)
		.innerJoin(
			user,
			eq(user.id, sql`coalesce(${r.publishedBy},${r.createdBy})`),
		)
		.where(editor(actor))
		.orderBy(desc(r.revision));
	const photos = await db
		.select({ id: images.id, name: images.name })
		.from(images)
		.where(editor(actor))
		.orderBy(desc(images.createdAt));
	const { entries } = await published(db);
	const [site] = await db
		.select({ open: publicSiteEnabled() })
		.from(sql`(values(1)) as site`);
	return {
		open: site.open,
		revisions,
		photos,
		forms: entries
			.filter((row) => row.section === "form")
			.map((row) => ({ id: row.familyId, title: row.title })),
	};
}
export type EditorState = Awaited<ReturnType<typeof readEditor>>;

function checkText(value: string) {
	ensure(
		validateEditorDocument(textToDocument(value)).success &&
			!/rich-(resource|task):/i.test(value),
		"Some of the text cannot be used. Remove embedded files and try again.",
	);
}
async function checkPage(tx: Database, actor: Actor, content: PageContent) {
	checkText(content.intro);
	const photos = new Set<string>();
	const note = (picture: PageContent["picture"]) => {
		if (picture?.kind === "photo") photos.add(picture.id);
	};
	note(content.picture);
	for (const row of content.sections) {
		if ("text" in row) checkText(row.text);
		if (row.kind === "text") note(row.picture);
		if (row.kind === "photos") row.photos.forEach(note);
	}
	if (!photos.size) return;
	const found = await tx
		.select({ id: images.id })
		.from(images)
		.where(and(inArray(images.id, [...photos]), editor(actor)));
	ensure(found.length === photos.size, "A photo is missing. Add it again.");
}
const moved = "Somebody else changed this page. Reload to see their version.";
export async function updatePages(db: Database, actor: Actor, raw: unknown) {
	actor = under(actor, "site.publish");
	const input = change.parse(raw);
	return db.transaction(async (tx) => {
		await allowed(tx, actor);
		const [target] =
			"id" in input
				? await tx
						.select({ page: r.page })
						.from(r)
						.where(and(eq(r.id, input.id), editor(actor)))
				: [
						{
							page: input.action === "save" ? input.page : ("layout" as const),
						},
					];
		ensure(target, moved);
		const { page } = target;
		// One change to a page at a time.
		await tx.execute(
			sql`select pg_advisory_xact_lock(hashtext(${`site:${page}`}))`,
		);
		const [latest] = await tx
			.select({ number: sql<number>`coalesce(max(${r.revision}),0)::int` })
			.from(r)
			.where(eq(r.page, page));
		const published = {
			revision: latest.number + 1,
			publishedAt: sql`statement_timestamp()`,
			publishedBy: actor.userId,
		};
		const open = and(eq(r.page, page), isNull(r.publishedAt), editor(actor));
		let id: string;
		if (input.action === "save" || input.action === "arrange") {
			const { content } = input;
			if (input.action === "save") await checkPage(tx, actor, input.content);
			else checkText(input.content.footer.text);
			// The editor started from the draft if there is one, else from the live version.
			const [current] = await tx
				.select({ id: r.id, draft: sql<boolean>`${r.publishedAt} is null` })
				.from(r)
				.where(eq(r.page, page))
				.orderBy(sql`${r.publishedAt} is null desc`, desc(r.revision))
				.limit(1);
			ensure((current?.id ?? null) === input.base, moved);
			const [saved] = current?.draft
				? await tx
						.update(r)
						.set({
							// A new id makes a second editor's older copy fail the check above.
							id: sql`gen_random_uuid()`,
							content,
							createdAt: sql`statement_timestamp()`,
							createdBy: actor.userId,
						})
						.where(and(open, eq(r.id, current.id)))
						.returning({ id: r.id })
				: await tx
						.insert(r)
						.values({
							page,
							content,
							revision: latest.number + 1,
							createdBy: actor.userId,
						})
						.returning({ id: r.id });
			ensure(saved, moved);
			id = saved.id;
		} else if (input.action === "publish") {
			const [saved] = await tx
				.update(r)
				.set(published)
				.where(and(open, eq(r.id, input.id)))
				.returning({ id: r.id });
			ensure(saved, moved);
			id = saved.id;
		} else if (input.action === "discard") {
			const [gone] = await tx
				.delete(r)
				.where(and(open, eq(r.id, input.id)))
				.returning({ id: r.id });
			ensure(gone, moved);
			id = gone.id;
		} else {
			const [earlier] = await tx
				.select({ content: r.content })
				.from(r)
				.where(
					and(
						eq(r.id, input.id),
						isNotNull(r.publishedAt),
						ne(sql`(${newest("site_revision")})`, sql`true`),
						editor(actor),
					),
				);
			ensure(earlier, moved);
			const [saved] = await tx
				.insert(r)
				.values({
					page,
					content: earlier.content,
					createdBy: actor.userId,
					...published,
				})
				.returning({ id: r.id });
			id = saved.id;
		}
		await appendAuditEvent(tx, {
			actor: createAuditActor("user", actor.userId),
			action: `site.page.${input.action}`,
			subject: createAuditSubject("site-revision", id),
			metadata: {
				page,
				officeId: actor.officeId ?? null,
				...(input.action === "restore" ? { from: input.id } : {}),
			},
		});
		return id;
	});
}
