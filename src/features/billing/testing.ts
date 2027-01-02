// A small association with homes, owners and books in 2025, for the tests of
// billing. Its clock stands still until a test moves it.
import { randomUUID as uid } from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import * as s from "#/db/schema";
import type { associations } from "../migration/testing";
import {
	applyLateCharges,
	changeCollections,
} from "../payments/collections.server";
import type { Rule } from "../payments/model";
import type { Tx } from "./context.server";
import { createDraft, issueInvoice } from "./invoices.server";
import type { Item, Policy } from "./model";
import { originals } from "./paper.server";

type Kit = Parameters<Parameters<ReturnType<typeof associations>>[0]>[0];
export type Home = { id: string; person: string; link: string };
export async function mapleHollow(kit: Kit) {
	const { db, pool, a } = kit;
	/** Sets the clock to 1:00 p.m. of a day. */
	const at = async (day: string) => {
		await pool.query(
			`create or replace function clock.statement_timestamp() returns timestamptz language sql stable as $$ select '${day}T17:00:00Z'::timestamptz $$`,
		);
	};
	await pool.query("create schema clock");
	await at("2025-01-02");
	// For this connection, and for every one that the pool opens later.
	const path = "set search_path to clock, pg_catalog, public";
	await pool.query(path);
	await pool.query(
		`do $$ begin execute format('alter database %I ${path}',current_database()); end $$`,
	);
	const rights = (userId: string, names: string[]) =>
		db.insert(s.accessGrants).values(
			names.map((name) => ({
				userId,
				role: "administrator",
				action: `accounting.${name}`,
				startsAt: new Date(0),
			})),
		);
	await rights(a.userId, ["approve", "send", "export"]);
	const signedIn = async () => {
		await db.update(s.accessGrants).set({ startsAt: new Date(0) });
		await db.update(s.session).set({ expiresAt: new Date("2099-01-01") });
	};
	await signedIn();
	const { fund, id: account } = await kit.chart();
	const [clearing, fees] = await db
		.insert(s.ledgerAccounts)
		.values([
			{ code: "1300", kind: "asset", name: "Processor" },
			{ code: "5300", kind: "expense", name: "Processor fees" },
		])
		.returning();
	await db.insert(s.postingMappings).values([
		{ fundId: fund.id, accountId: clearing.id, purpose: "clearing" },
		{ fundId: fund.id, accountId: fees.id, purpose: "processorFees" },
	]);
	const write = <T>(work: (tx: Tx) => Promise<T>) =>
		db.transaction((tx) => work(tx as Tx));
	let lots = 0;
	/** A home with its owner, who chose email or did not. */
	async function home(email = true, startsOn = "2020-01-01"): Promise<Home> {
		const id = uid();
		lots++;
		await db.insert(s.properties).values({
			id,
			createdBy: a.userId,
			lotId: String(lots),
			streetAddress: `${lots} Maple Hollow\nMaple, NY 12000`,
			status: "active",
		});
		return { id, ...(await owner(id, `Owner ${lots}`, email, startsOn)) };
	}
	/** Becomes the one who gets the bills. */
	async function owner(
		propertyId: string,
		name: string,
		email = true,
		startsOn = "2020-01-01",
	) {
		const person = uid(),
			link = uid();
		await db.insert(s.people).values({
			id: person,
			createdBy: a.userId,
			name,
			kind: "individual",
			email: `${person}@example.test`,
		});
		await db.insert(s.contactChoices).values({
			personId: person,
			createdBy: a.userId,
			revision: 1,
			emailNotice: email,
			postal: !email,
			shareName: false,
			shareEmail: false,
			sharePhone: false,
			shareAddress: false,
		});
		await db.insert(s.propertyRelationships).values({
			id: link,
			createdBy: a.userId,
			propertyId,
			personId: person,
			role: "owner",
			residence: "resident",
			startsOn,
		});
		await db
			.delete(s.deliveryContacts)
			.where(eq(s.deliveryContacts.propertyId, propertyId));
		await db.insert(s.deliveryContacts).values({
			relationshipId: link,
			propertyId,
			primary: true,
			createdBy: a.userId,
		});
		return { person, link };
	}
	/** An issued invoice in equal installments. */
	async function bill(
		to: { id: string; person: string },
		cents: number,
		issueDate: string,
		dueDates: string[],
		description = "Dues",
		kind: Item["kind"] = "other",
	) {
		const id = uid();
		await write(async (tx) => {
			await createDraft(tx, a, id, {
				payerId: to.person,
				propertyId: to.id,
				fundId: fund.id,
				issueDate,
				dueDates,
				items: [
					{
						kind,
						description,
						quantity: 1000,
						unitCents: cents,
						accountId: account("4000"),
					},
				],
			});
			await issueInvoice(tx, a, id);
		});
		return id;
	}
	const rule = (values: Partial<Rule> = {}) =>
		changeCollections(
			a,
			{
				action: "rule",
				scope: "association",
				reason: "",
				rule: {
					from: "2025-01-01",
					note: "",
					grace: 10,
					flat: 1000,
					bps: null,
					base: "outstanding",
					monthly: false,
					repeatDays: null,
					cap: null,
					imported: false,
					accountId: account("4100"),
					reminder: null,
					escalate: null,
					...values,
				},
			},
			db,
		);
	/** Puts late charges elsewhere in the order of what a payment covers. */
	const order = async (late: NonNullable<Policy["late"]>) => {
		const [last] = await db
			.select()
			.from(s.billingPolicies)
			.orderBy(desc(s.billingPolicies.revision))
			.limit(1);
		await db.insert(s.billingPolicies).values({
			revision: last.revision + 1,
			actorId: a.userId,
			settings: { ...last.settings, late },
		});
	};
	/** What the ledger says a home owes, less what it holds for its people. */
	async function ledger(propertyId: string) {
		const { rows } = await pool.query<{ cents: number }>(
			`select coalesce(sum(case l.side when 'debit' then l.cents else -l.cents end),0)::int as cents
 from journal_line l where l.property_id=$1 and l.account_id=any($2)`,
			[propertyId, [account("1100"), account("2100")]],
		);
		return rows[0].cents;
	}
	return {
		db,
		pool,
		a,
		at,
		fund,
		account,
		write,
		rights,
		signedIn,
		home,
		owner,
		bill,
		rule,
		order,
		ledger,
		late: () => applyLateCharges(undefined, db),
		async clean() {
			const files = await db
				.select({ key: s.invoices.pdfKey })
				.from(s.invoices);
			for (const { key } of files) if (key) await originals.deleteObject(key);
		},
	};
}
export type Maple = Awaited<ReturnType<typeof mapleHollow>>;
/** The debits less the credits of each entry and fund that do not balance. */
export const uneven = ({ db }: Maple) =>
	db.execute(
		sql`select entry_id,fund_id from journal_line group by 1,2 having sum(case side when 'debit' then cents else -cents end)<>0`,
	);
