// Residents may now see imported payments that name nobody. Payments imported
// before that kept the name of an unknown payer only in the details, or nowhere.
import { randomUUID as uid } from "node:crypto";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { importedPayments, ownImported } from "../billing/read.server";
import { associations } from "./testing";

const earlier = associations("_import_money");

it("shows a resident only their own and nameless payments of earlier imports", async () => {
	await earlier(async ({ db, pool, a, resident, upgrade }) => {
		const oak = uid(),
			elm = uid();
		await db.insert(schema.properties).values(
			[oak, elm].map((id, i) => ({
				id,
				lotId: String(i + 1),
				streetAddress: `${i + 1} Oak Drive`,
				status: "active" as const,
				createdBy: a.userId,
			})),
		);
		const join = async (name: string, propertyId: string) => {
			const personId = uid();
			await db.insert(schema.people).values({
				id: personId,
				name,
				kind: "individual",
				createdBy: a.userId,
			});
			await db.insert(schema.propertyRelationships).values({
				id: uid(),
				propertyId,
				personId,
				role: "owner",
				residence: "resident",
				startsOn: "2020-01-01",
				createdBy: a.userId,
			});
			return { personId, actor: await resident(personId) };
		};
		const dana = await join("Dana Elm", oak),
			eli = await join("Eli Elm", oak),
			finn = await join("Finn Fir", elm);

		// The rows as the earlier version wrote them, one batch for each way the
		// columns of a file could be mapped.
		const batch = async (mapping: Record<string, unknown>) => {
			const source = uid(),
				run = uid();
			await pool.query(
				"insert into migration_source(id,actor_id,name,label,kind,digest,bytes,storage_key) values ($1::uuid,$2,'payments.csv','Prior export','csv',$1::uuid::text,1,$1::uuid::text)",
				[source, a.userId],
			);
			await pool.query(
				`insert into migration_run(id,actor_id,options,source_id,segment,financial,snapshot,totals) values ($1::uuid,$2,$3,$4,'0',false,$1::uuid::text,'{}')`,
				[
					run,
					a.userId,
					{
						sourceId: source,
						agreement: "Minutes",
						strategy: "opening",
						cutover: "2025-12-31",
						plan: { type: "records", sheet: 0, header: 0, mapping },
					},
					source,
				],
			);
			return run;
		};
		const common = { category: { value: "payment" }, id: 0, date: 1 };
		const named = await batch({ ...common, payer: 2 }),
			both = await batch({ ...common, payer: 2, details: 3 }),
			noted = await batch({ ...common, details: 3 }),
			byId = await batch({ ...common, person: 2 });
		let row = 1;
		const paid = async (
			run: string,
			cents: number,
			details: string,
			personId: string | null = null,
			person: string | null = null,
			propertyId = oak,
		) => {
			row += 1;
			await pool.query(
				"insert into archive_record(id,run_id,row,category,external,day,label,details,cents,property_id,person_id,person) values ($1::uuid,$2,$3,'payment',$1::uuid::text,'2025-02-01','Payment received',$4,$5,$6,$7,$8)",
				[uid(), run, row, details, cents, propertyId, personId, person],
			);
		};
		await paid(named, 100, "Paid by Dana Elm", dana.personId);
		await paid(named, 200, "Paid by Eli Elm", eli.personId);
		await paid(named, 300, "Paid by Gus Hazel");
		await paid(named, 400, "");
		// The file had a payer column and a note, and only the note was kept.
		await paid(both, 500, "Check 204");
		await paid(both, 600, "Check 205", dana.personId);
		await paid(both, 700, "");
		await paid(noted, 800, "Check 206");
		await paid(byId, 900, "", null, "OWN-7");
		await paid(named, 1000, "", null, null, elm);

		await upgrade();
		const seen = async ({ actor }: typeof dana) =>
			(await importedPayments(db, ownImported(actor)))
				.map((p) => p.amount)
				.sort((x, y) => Number(x) - Number(y));
		expect(await seen(dana)).toEqual([100, 400, 600, 700, 800]);
		expect(await seen(eli)).toEqual([200, 400, 700, 800]);
		expect(await seen(finn)).toEqual([1000]);
		// The office still sees every payment, and who it names.
		const all = await importedPayments(db, undefined);
		expect(all).toHaveLength(10);
		expect(all.find((p) => p.amount === 300)?.payerName).toBe("Gus Hazel");
	});
}, 60000);
