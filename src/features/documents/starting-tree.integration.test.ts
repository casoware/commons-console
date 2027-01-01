import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { associations } from "../migration/testing";
import { browse } from "./browse.server";

type Row = {
	category: string;
	folder?: string;
	versions: {
		name: string;
		release?: string;
		withdrawn?: boolean;
		expiresOn?: string;
	}[];
};
const association = associations("_document_folders");
const rows: Row[] = [
	{
		category: "minutes",
		folder: "2026 / Board",
		versions: [
			{ name: "May.pdf", release: "public" },
			{ name: "Secret draft.pdf" },
		],
	},
	// The same name twice, and the narrower one is older.
	{ category: "budgets", versions: [{ name: "Budget.pdf" }] },
	{
		category: "budgets",
		versions: [{ name: "budget.PDF", release: "member" }],
	},
	{
		category: "other",
		folder: "Lawsuit",
		versions: [{ name: "Advice.pdf", release: "public", withdrawn: true }],
	},
	{ category: "other", versions: [{ name: "Loose.pdf" }] },
	{
		category: "policies",
		folder: "policies",
		versions: [{ name: "Pool.pdf" }],
	},
	{
		category: "insurance",
		versions: [
			{ name: "Policy.pdf", release: "public", expiresOn: "2001-01-01" },
		],
	},
];
const counts = `select (select count(*)::int from document) documents,(select count(*)::int from document_version) versions,
 (select count(*)::int from document_release) releases,
 (select md5(string_agg(v::text,',' order by v.id)) from (select id,document_id,version,name,folder,category,storage_key,sha256 from document_version) v) files,
 (select md5(string_agg(r::text,',' order by r.id)) from (select id,version_id,audience,approved_at,published_at,withdrawn_at from document_release) r) history`;

it("puts earlier documents into a tree and opens nothing new", () =>
	association(async ({ db, pool, operator, upgrade, a }) => {
		for (const { category, folder = "", versions } of rows) {
			const id = randomUUID();
			await pool.query(
				"insert into document(id,created_by,current_version) values ($1,$2,$3)",
				[id, a.userId, versions.length],
			);
			for (const [index, one] of versions.entries()) {
				const versionId = randomUUID();
				await pool.query(
					`insert into document_version(id,document_id,version,storage_key,name,content_type,byte_count,sha256,created_by,folder,category,expires_on)
 values ($1::uuid,$2,$3,'documents/'||$1::text,$4,'application/pdf',1,repeat('0',64),$5,$6,$7,$8)`,
					[
						versionId,
						id,
						index + 1,
						one.name,
						a.userId,
						folder,
						category,
						one.expiresOn ?? null,
					],
				);
				if (one.release)
					await pool.query(
						`insert into document_release(version_id,audience,approved_by,published_at,published_by,withdrawn_at,withdrawn_by)
 values ($1,$2,$3,now(),$3,$4,$5)`,
						[
							versionId,
							one.release,
							a.userId,
							one.withdrawn ? new Date() : null,
							one.withdrawn ? a.userId : null,
						],
					);
			}
		}
		await pool.query(
			"insert into access_grant(role,action) values ('visitor','site.view')",
		);
		const before = (await pool.query(counts)).rows[0];
		expect(before).toMatchObject({ documents: 7, versions: 8, releases: 4 });
		await upgrade();
		expect((await pool.query(counts)).rows[0]).toEqual(before);

		const board = await operator(["documents.correct"]);
		const mine = await browse(db, board, {});
		const all = await pool.query(
			`select d.name,f.name as folder from document d join document_folder f on f.id=d.folder_id order by f.name,d.name`,
		);
		expect(all.rows.map((row) => `${row.folder}: ${row.name}`)).toEqual([
			"Board: May.pdf",
			"Budgets: Budget (2).pdf",
			"Budgets: budget.PDF",
			"Insurance: Policy.pdf",
			"Lawsuit: Advice.pdf",
			"Other documents: Loose.pdf",
			"Policies: Pool.pdf",
		]);
		expect(mine.tree.map(({ path, audience }) => [path, audience])).toEqual([
			["policies", "board"],
			["meeting-minutes", "public"],
			["meeting-minutes/2026", "public"],
			["meeting-minutes/2026/board", "public"],
			["budgets", "member"],
			["insurance", "public"],
			["lawsuit", "board"],
			["other-documents", "board"],
		]);
		// A visitor still has the one version that was open, under its own name.
		// An expired version shows nobody its folder.
		const visitor = await browse(db, null, {
			path: "meeting-minutes/2026/board/may.pdf",
		});
		expect(visitor.open).toMatchObject({ name: "May.pdf", version: 1 });
		expect(visitor.tree.map((place) => place.name)).toEqual([
			"Meeting minutes",
			"2026",
			"Board",
		]);
		expect(JSON.stringify(visitor)).not.toMatch(
			/draft|budget|lawsuit|insurance|polic|loose/i,
		);
	}));
