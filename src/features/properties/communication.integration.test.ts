import { randomUUID as uid } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { associations } from "../migration/testing";

const earlier = associations("_one_communication_choice");

it("keeps every refusal and the whole history when it upgrades, and decides nothing for a mix", () =>
	earlier(async ({ db, pool, a, upgrade }) => {
		const createdBy = a.userId;
		type Old = [
			email: boolean,
			news: boolean,
			post: boolean,
			revision?: number,
		];
		const add = async (
			name: string,
			rows: Old[],
			rest: Partial<typeof s.contactChoices.$inferInsert> = {},
		) => {
			const personId = uid();
			await db.insert(s.people).values({
				id: personId,
				name,
				kind: "individual",
				revision: 2,
				createdBy,
			});
			const made: number[] = [];
			for (const [emailNotice, optionalNews, postal, revision = 2] of rows) {
				const { rows: saved } = await pool.query<{ id: number }>(
					`insert into contact_choice(person_id,revision,postal,email_notice,optional_news,share_name,share_email,share_phone,share_address,confirmed_on,created_by)
 values($1,$2,$3,$4,$5,false,false,false,false,$6,$7) returning id`,
					[
						personId,
						revision,
						postal,
						emailNotice,
						optionalNews,
						rest.confirmedOn ?? null,
						createdBy,
					],
				);
				made.push(saved[0].id);
			}
			return made;
		};
		await add("Yes", [
			[false, false, true],
			[true, true, false],
		]);
		await add("Refused", [
			[true, true, false],
			[false, false, false],
		]);
		await add("Post", [[false, false, true]]);
		await add("Refused an earlier address", [[false, false, true, 1]]);
		await add("Notices only", [[true, false, false]]);
		await add("News only", [[false, true, false]]);
		await add("Both ways", [[true, true, true]]);
		const imported = [
			...(await add("Imported", [[false, false, true]])),
			// A correction copied it, and nobody was asked.
			...(
				await add("Imported and corrected", [
					[false, false, true, 1],
					[false, false, true, 2],
				])
			).slice(0, 1),
			...(
				await add("Imported, then refused", [
					[true, false, false, 1],
					[false, false, false, 2],
				])
			).slice(0, 1),
			...(await add("Imported and confirmed", [[false, false, true]], {
				confirmedOn: "2026-01-01",
			})),
		];
		const source = uid(),
			run = uid();
		await pool.query(
			"insert into migration_source(id,actor_id,name,label,kind,digest,bytes,storage_key) values ($1::uuid,$2,'roster.csv','Prior export','csv',$1::uuid::text,1,$1::uuid::text)",
			[source, createdBy],
		);
		await pool.query(
			"insert into migration_run(id,actor_id,options,source_id,segment,financial,snapshot,totals,created) values ($1::uuid,$2,'{}',$3,'0',false,$1::uuid::text,'{}',$4)",
			[run, createdBy, source, JSON.stringify({ choices: imported })],
		);
		const old = async () =>
			(
				await pool.query(
					"select to_jsonb(c) - 'electronic' as row from contact_choice c order by id",
				)
			).rows.map(({ row }) => row);
		const before = await old();

		await upgrade();

		// Nothing is gone, and no record says anything else than it did.
		expect(await old()).toEqual(before);
		const rows = await db
			.select({
				name: s.people.name,
				electronic: s.contactChoices.electronic,
			})
			.from(s.contactChoices)
			.innerJoin(s.people, eq(s.people.id, s.contactChoices.personId))
			.orderBy(asc(s.contactChoices.id));
		const latest = new Map(rows.map((row) => [row.name, row.electronic]));
		expect(Object.fromEntries(latest)).toEqual({
			Yes: true,
			Refused: false,
			Post: false,
			"Refused an earlier address": false,
			"Notices only": null,
			"News only": null,
			"Both ways": null,
			Imported: null,
			"Imported and corrected": null,
			"Imported, then refused": false,
			"Imported and confirmed": false,
		});
		// Only the latest record of a person became an answer.
		expect(rows.filter((row) => row.electronic !== null)).toHaveLength(6);
	}));
