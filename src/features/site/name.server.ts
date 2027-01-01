import { and, eq, isNotNull, type SQL, sql } from "drizzle-orm";
import { association } from "#/db/schema";
import { excerpt } from "./excerpt";
import { defaultLayout, type Layout } from "./pages";
import { siteRevisions as r } from "./schema";
import type { Database } from "./site.server";

// Jobs and server commands write mail too, so this file must not reach the
// web server runtime.
export const newest = (alias: string): SQL =>
	sql.raw(`${alias}.published_at is not null and not exists(select 1 from site_revision newer
 where newer.page=${alias}.page and newer.revision>${alias}.revision and newer.published_at is not null)`);

type Identity = { name: string | null; legal: string | null };
// The name documents carry, and the shorter one an editor may give headers.
export const fullName = (identity: Identity) => identity.name || identity.legal;
export const communityName = (layout: Layout, identity: Identity) =>
	layout.name || fullName(identity);

// The name in headers, tab titles and mail. Sign-in shows it too, so it is read
// whether or not the public site is open.
export async function readName(db: Pick<Database, "select">) {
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

/**
 * What a message calls the association, in its subject and its text. Before
 * anybody entered a name it still has to make sense in a sentence.
 */
export async function mailName(db: Pick<Database, "select">) {
	const name = (await readName(db)).replace(/[\s\p{Cc}]+/gu, " ").trim();
	return excerpt(name, 120) || "your association";
}

/** The last line of every message: who sent it, and why to this address. */
export const sentBy = (name: string, because: string) =>
	`Sent by ${name}, because ${because}.`;
