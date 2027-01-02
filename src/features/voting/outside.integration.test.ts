// A contest counted outside the application, from the register to the published
// result. The election, the homes and the people are invented.
import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { unzipSync } from "fflate";
import { expect, it } from "vitest";
import * as schema from "#/db/schema";
import { createPrivateFiles } from "#/lib/private-files.server";
import { type Actor, readActor } from "../access/access.server";
import { changeCustody, download } from "../custody/custody.server";
import { calendar, workspace } from "../meetings/meetings.server";
import { packet } from "../meetings/packet.server";
import { hash } from "../migration/files.server";
import { associations } from "../migration/testing";
import { change } from "./ballot.server";
import { dashboard } from "./dashboard.server";
import { results } from "./export.server";
import { answerSheet, type Question } from "./model";
import { certificateFigures, onlineResult, pilot } from "./pilot.fixture";
import { voterList } from "./voters.server";

const association = associations();
type Kit = Parameters<Parameters<typeof association>[0]>[0];
const minutes = (n: number) => new Date(Date.now() + n * 60000).toISOString();
const date = () =>
	new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const resolution: Question = {
	title: "Adopt the invented budget",
	description: "Adopt it or not",
	kind: "resolution",
	seats: 1,
	limit: 1,
	options: [
		{ name: "Yes", biography: "" },
		{ name: "No", biography: "" },
	],
};
const rules = {
	cutoff: "2023-07-01",
	opens: minutes(-120),
	closes: minutes(60),
	electorate: "membership",
	quorum: 3,
	presence: "participation",
	abstentionCounts: true,
	threshold: { numerator: 0, denominator: 1, comparison: "at least" },
	denominator: "decisive",
	tie: "chair",
	proxy: "substitution",
	joint: "either",
	representatives: true,
	channels: ["online", "paper", "in person"],
	authority: "Invented rule",
};

async function election(
	{ db, pool, operator, resident, root }: Kit,
	homes: string[],
	{
		question = pilot.question as Question,
		mode = "outside",
		changes = {},
		votes = [] as number[],
	} = {},
) {
	// Compiling each rule takes longer than these small tables need.
	await pool.query("set jit=off");
	const registrar = await operator([
		"meetings.view",
		"meetings.manage",
		"voting.manage",
		"voting.register",
		"voting.approve",
	]);
	const clerk = await operator(["meetings.view", "voting.count"]);
	const certifier = await operator([
		"meetings.view",
		"voting.certify",
		"custody.export",
	]);
	const createdBy = registrar.userId;
	const meetingId = randomUUID();
	await db.insert(schema.meetings).values({
		id: meetingId,
		title: "Annual meeting",
		kind: "annual",
		audience: "board",
		location: "Office",
		agenda: "Agenda",
		startsAt: new Date(),
		endsAt: new Date(minutes(60)),
		approvedAt: new Date(),
		approvedBy: createdBy,
		createdBy,
	});
	await db.insert(schema.accessGrants).values(
		[registrar, clerk, certifier].map(({ userId }) => ({
			userId,
			role: "board",
			action: "meetings.view",
		})),
	);
	const owners: { personId: string; propertyId: string; id: string }[] = [];
	for (const [i, streetAddress] of homes.entries()) {
		const [home] = await db
			.insert(schema.properties)
			.values({
				id: randomUUID(),
				lotId: randomUUID(),
				streetAddress,
				status: "active",
				createdBy,
			})
			.returning();
		const [person] = await db
			.insert(schema.people)
			.values({
				id: randomUUID(),
				name: `Owner ${i + 1}`,
				kind: "individual",
				createdBy,
			})
			.returning();
		const [link] = await db
			.insert(schema.propertyRelationships)
			.values({
				id: randomUUID(),
				propertyId: home.id,
				personId: person.id,
				role: "owner",
				residence: "absentee",
				startsOn: "2021-01-01",
				createdBy,
			})
			.returning();
		owners.push({ personId: person.id, propertyId: home.id, id: link.id });
	}
	const id = (await change(db, registrar, {
		action: "draft",
		meetingId,
		binding: true,
		mode,
		rules: { ...rules, ...changes },
		question,
	})) as string;
	await change(db, registrar, { action: "snapshot", id });
	const seats = () =>
		db
			.select()
			.from(schema.votingSeats)
			.where(eq(schema.votingSeats.contestId, id));
	const ordered = async () => {
		const rows = await seats();
		return owners.map((owner) => {
			const seat = rows.find((row) => row.propertyId === owner.propertyId);
			if (!seat) throw new Error("No seat");
			return seat.id;
		});
	};
	const seatIds = await ordered();
	for (const [i, count] of votes.entries())
		await change(db, registrar, {
			action: "weigh",
			id,
			seatIds: [seatIds[i]],
			votes: count,
		});
	const live = (ids: string[]) =>
		db
			.select()
			.from(schema.ballotIssues)
			.where(isNull(schema.ballotIssues.voidedAt))
			.then((rows) =>
				ids.map((seatId) => {
					const row = rows.find((row) => row.seatId === seatId);
					if (!row) throw new Error("No ballot");
					return row.id;
				}),
			);
	const files = createPrivateFiles(["documents"], root);
	// A file as the person who adds the certificate uploads it.
	async function signed(author = clerk, content = "signed") {
		const documentId = randomUUID();
		const storageKey = files.createKey("documents");
		await files.putObject(storageKey, Buffer.from(content));
		await db.insert(schema.documents).values({
			id: documentId,
			createdBy: author.userId,
			currentVersion: 1,
			evidence: "certificate",
		});
		const [version] = await db
			.insert(schema.documentVersions)
			.values({
				id: randomUUID(),
				documentId,
				version: 1,
				createdBy: author.userId,
				storageKey,
				name: "certificate.pdf",
				contentType: "application/pdf",
				byteCount: content.length,
				sha256: hash(Buffer.from(content)),
			})
			.returning();
		return version.id;
	}
	return {
		id,
		meetingId,
		registrar,
		clerk,
		certifier,
		owners,
		seatIds,
		live,
		signed,
		resident,
		open: () => change(db, registrar, { action: "approve", id }),
		issue: (from: string[], channel: string, replaces?: string) =>
			change(db, registrar, {
				action: "issue",
				id,
				seatIds: from,
				channel,
				replaces,
			}),
		back: async (from: string[]) =>
			change(db, registrar, {
				action: "return",
				id,
				issueIds: await live(from),
				receivedOn: date(),
			}),
		lock: () => change(db, registrar, { action: "lock", id }),
		certificate: async (figures: object, extra = {}) =>
			change(db, clerk, {
				action: "certificate",
				id,
				...figures,
				tellers: [
					{ name: "Tess Teller", role: "Independent teller" },
					{ name: "Theo Teller", role: "Observer" },
				],
				method: "Two hand counts of the paper, added to the online totals",
				countedAt: new Date().toISOString(),
				evidenceId: await signed(),
				...extra,
			}),
		pending: async () => {
			const [row] = await db
				.select()
				.from(schema.voteCertificates)
				.where(
					and(
						eq(schema.voteCertificates.contestId, id),
						isNull(schema.voteCertificates.confirmedAt),
						isNull(schema.voteCertificates.rejectedAt),
					),
				);
			return row?.id;
		},
		confirm: (a: Actor, certificateId: string) =>
			change(db, a, {
				action: "confirm certificate",
				id,
				certificateId,
				checked: true,
			}),
	};
}
// Runs the invented election up to the lock. Returns the steps that follow.
async function rehearsal(kit: Kit) {
	const e = await election(kit, pilot.homes);
	await e.open();
	const online = e.seatIds.slice(0, pilot.online);
	const paper = e.seatIds.slice(pilot.online);
	await e.issue(online, "online");
	await e.issue(paper, "paper");
	await e.back(online.slice(0, pilot.onlineBallots.length));
	await e.back(paper.slice(0, pilot.paperBallots.length));
	await e.lock();
	return { ...e, online, paper };
}

it("holds one live ballot for each home across online, proxy and paper", () =>
	association(async (kit) => {
		const { db, pool } = kit;
		const e = await election(kit, pilot.homes.slice(0, 4), {
			question: resolution,
		});
		const [one, two, three, four] = e.seatIds;
		await expect(e.issue([one], "paper")).rejects.toThrow();
		await e.open();
		await e.issue([one, two], "online");
		// The whole step is refused, and the home is named.
		await expect(e.issue([three, one], "paper")).rejects.toThrow(
			"Already holds a ballot: 1 Maple Hollow Road",
		);
		// Two registrars at once. One ballot goes out.
		const race = await Promise.allSettled([
			e.issue([three], "paper"),
			e.issue([three], "online"),
			e.issue([three], "paper"),
		]);
		expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		await expect(
			pool.query(
				"insert into vote_ballot_issue(seat_id,channel,created_by) values ($1,'paper',$2)",
				[three, e.registrar.userId],
			),
		).rejects.toThrow("vote_issue_once");
		// A lost ballot becomes void plus a new one, linked to it.
		const [lost] = await e.live([one]);
		await e.issue([one], "paper", "lost or not delivered");
		const chain = await db
			.select()
			.from(schema.ballotIssues)
			.where(eq(schema.ballotIssues.seatId, one));
		expect(chain).toHaveLength(2);
		expect(chain.find((row) => row.id === lost)).toMatchObject({
			channel: "online",
			voidReason: "lost or not delivered",
		});
		expect(chain.find((row) => row.id !== lost)).toMatchObject({
			channel: "paper",
			replacesId: lost,
			voidedAt: null,
		});
		// The proxy holder takes the one ballot of the home, or nobody does.
		const [authority] = await db
			.select()
			.from(schema.votingAuthorities)
			.where(eq(schema.votingAuthorities.seatId, four));
		const proxy = {
			action: "paper proxy",
			id: e.id,
			seatId: four,
			grantorId: authority.id,
			holder: "Pat Proxy",
			receivedAt: minutes(-1),
			reason: "signed paper on file",
		};
		await expect(
			change(db, e.registrar, { ...proxy, seatId: one }),
		).rejects.toThrow();
		await expect(
			change(db, e.registrar, { ...proxy, reason: undefined, note: "Yes" }),
		).rejects.toThrow();
		await change(db, e.registrar, proxy);
		await expect(e.issue([four], "paper")).rejects.toThrow("Verify or revoke");
		const [given] = await db.select().from(schema.proxies);
		await change(db, e.registrar, {
			action: "verify",
			id: e.id,
			seatId: four,
			proxyId: given.id,
			reason: "signed paper on file",
		});
		await e.issue([four], "paper");
		expect(
			(
				await db
					.select()
					.from(schema.ballotIssues)
					.where(eq(schema.ballotIssues.seatId, four))
			)[0].proxyId,
		).toBe(given.id);
		await expect(
			change(db, e.registrar, {
				action: "revoke",
				id: e.id,
				seatId: four,
				proxyId: given.id,
				reason: "withdrawn in writing",
			}),
		).rejects.toThrow("already holds a ballot");
		// Back once. A ballot in the box cannot be exchanged or taken out.
		await e.back([one, four]);
		await expect(e.back([one])).rejects.toThrow("Nothing was marked");
		await expect(
			e.issue([one], "paper", "lost or not delivered"),
		).rejects.toThrow("Already returned");
		const takeOut = async (reason: string) =>
			change(db, e.registrar, {
				action: "void issue",
				id: e.id,
				issueIds: await e.live([one]),
				reason,
			});
		await expect(takeOut("lost or not delivered")).rejects.toThrow();
		await takeOut("marked by mistake");
		await expect(
			change(db, e.registrar, {
				action: "decide",
				id: e.id,
				seatId: four,
				decision: "excluded",
				reason: "authority disputed",
			}),
		).rejects.toThrow("Void the ballot");
		// The clerk and the certifier do not keep the register.
		for (const other of [e.clerk, e.certifier])
			await expect(
				change(db, other, {
					action: "issue",
					id: e.id,
					seatIds: [one],
					channel: "paper",
				}),
			).rejects.toThrow();
		await e.lock();
		await expect(e.back([two])).rejects.toThrow();
	}));

it("needs figures that add up and two people, and never changes afterwards", () =>
	association(async (kit) => {
		const { db, pool } = kit;
		const e = await election(kit, pilot.homes);
		await e.open();
		await e.issue(e.seatIds.slice(0, 11), "paper");
		await e.back(e.seatIds.slice(0, 10));
		const good = certificateFigures();
		const figures = { ...good, issued: 11 };
		await expect(e.certificate(figures)).rejects.toThrow();
		await e.lock();
		for (const [wrong, why] of [
			[{ issued: 13 }, "more than the 12 entitled"],
			[{ issued: 9 }, "more than the 9 issued"],
			[{ spoiled: 10 }, "Spoiled"],
			[{ totals: [7, 8, 6, 4] }, "25 votes is more than the 24"],
			[{ totals: [24, 0, 0] }, "every option"],
			[{ issued: 12 }, "The register shows 11 issued and 10 returned"],
		] as const)
			await expect(e.certificate({ ...figures, ...wrong })).rejects.toThrow(
				why,
			);
		await expect(
			e.certificate({ ...figures, totals: [-1, 0, 0, 0] }),
		).rejects.toThrow();
		await expect(
			e.certificate(figures, { note: "3 Maple Hollow Road chose Ann" }),
		).rejects.toThrow("Leave out addresses");
		await expect(
			e.certificate(figures, { evidenceId: randomUUID() }),
		).rejects.toThrow("signed file");
		// The registrar and the certifier do not enter it.
		for (const other of [e.registrar, e.certifier])
			await expect(
				change(db, other, {
					action: "certificate",
					id: e.id,
					...figures,
					tellers: [{ name: "Tess Teller", role: "Teller" }],
					method: "Counted",
					countedAt: new Date().toISOString(),
					evidenceId: await e.signed(other),
				}),
			).rejects.toThrow();
		await e.certificate(figures);
		const first = (await e.pending()) ?? "";
		await expect(e.certificate(figures)).rejects.toThrow("waiting");
		// Nothing is published yet.
		expect(await db.select().from(schema.voteTallies)).toEqual([]);
		// The right to certify does not let the person confirm their own entry.
		await expect(e.confirm(e.clerk, first)).rejects.toThrow();
		await db.insert(schema.accessGrants).values({
			userId: e.clerk.userId,
			role: "administrator",
			action: "voting.certify",
		});
		await expect(e.confirm(e.clerk, first)).rejects.toThrow("Somebody other");
		// Nor does a second office: the rule goes by the person.
		for (const action of ["voting.count", "voting.certify"]) {
			const [office] = await db
				.insert(schema.offices)
				.values({ title: action, kind: "officer" })
				.returning();
			await db.insert(schema.accessGrants).values(
				[action, "meetings.view"].map((action) => ({
					role: "officer",
					action,
					officeId: office.id,
				})),
			);
			await db.insert(schema.officeTerms).values({
				officeId: office.id,
				userId: e.clerk.userId,
				startsAt: new Date(0),
			});
		}
		await db
			.insert(schema.sessionOffice)
			.values({ sessionId: e.clerk.sessionId, officeId: null });
		const both = await readActor(db, e.clerk);
		expect(new Set(both.seats?.map((seat) => seat.officeId)).size).toBe(2);
		await expect(e.confirm(both, first)).rejects.toThrow("Somebody other");
		await db.delete(schema.sessionOffice);
		await expect(
			pool.query(
				"update vote_certificate set confirmed_at=now(), confirmed_by=created_by where id=$1",
				[first],
			),
		).rejects.toThrow("vote_certificate_two_people");
		await expect(e.confirm(e.registrar, first)).rejects.toThrow();
		const twice = await Promise.allSettled([
			e.confirm(e.certifier, first),
			e.confirm(e.certifier, first),
		]);
		expect(twice.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		const [contest] = await db
			.select()
			.from(schema.votes)
			.where(eq(schema.votes.id, e.id));
		expect(contest.status).toBe("certified");
		for (const statement of [
			"update vote_certificate set returned=9",
			"update vote_certificate set note='x'",
			"update vote_certificate set confirmed_at=null, confirmed_by=null",
			"delete from vote_certificate",
			"update vote_tally set result='{}'",
			"delete from vote_tally",
			"update vote_ballot_issue set returned_on=null, returned_by=null",
			"delete from vote_ballot_issue",
			"update voting_seat set votes=2",
		])
			await expect(pool.query(statement)).rejects.toThrow();
		// A correction is a new certificate that names the one it replaces.
		const corrected = { ...figures, totals: [7, 7, 6, 3] };
		const reason = { note: "The tellers counted one sheet twice" };
		await expect(e.certificate(corrected, reason)).rejects.toThrow("changed");
		await expect(e.certificate(corrected, { corrects: first })).rejects.toThrow(
			"Say why",
		);
		await e.certificate(corrected, { ...reason, corrects: first });
		const second = (await e.pending()) ?? "";
		await change(db, e.certifier, {
			action: "reject certificate",
			id: e.id,
			certificateId: second,
			note: "The file is unsigned",
		});
		await e.certificate(corrected, { ...reason, corrects: first });
		await e.confirm(e.certifier, (await e.pending()) ?? "");
		const rows = await db.select().from(schema.voteCertificates);
		expect(rows).toHaveLength(3);
		expect(rows.find((row) => row.id === first)?.totals).toEqual(good.totals);
		const view = await dashboard(db, e.certifier);
		expect(view.tally[0].result.totals.map((t) => t.votes)).toEqual([
			7, 7, 6, 3,
		]);
	}));

it("has no row or column that links a home or a person to a choice", () =>
	association(async (kit) => {
		const { db, pool } = kit;
		const e = await rehearsal(kit);
		await e.certificate(certificateFigures());
		await e.confirm(e.certifier, (await e.pending()) ?? "");
		// Every table that refers to a home's entitlement, at any distance, with
		// the columns that could hold words or numbers. A new one has to be looked
		// at and added here.
		const { rows } = await pool.query<{ column: string }>(`
with recursive refers as (
 select 'voting_seat'::regclass::oid as id
 union select c.conrelid from pg_constraint c join refers on c.confrelid=refers.id where c.contype='f')
select table_class.relname||'.'||a.attname as column from refers join pg_class table_class on table_class.oid=refers.id
 join pg_attribute a on a.attrelid=refers.id and a.attnum>0 and not a.attisdropped
where format_type(a.atttypid,null) not in ('uuid','boolean','date','timestamp with time zone')
 and not exists(select 1 from pg_constraint c where c.conrelid=refers.id and c.contype='f' and a.attnum=any(c.conkey) and c.confrelid='"user"'::regclass)
order by 1`);
		const columns = rows.map((row) => row.column);
		// The choices column hangs on a participation, which a contest counted
		// outside cannot have.
		const recorded = [
			"recorded_vote.choices",
			"vote_participation.channel",
			"vote_participation.method",
			"vote_participation.void_reason",
		];
		expect(columns).toEqual(
			[
				...recorded,
				// Fixed lists, checked by the database.
				"vote_ballot_issue.channel",
				"vote_ballot_issue.method",
				"vote_ballot_issue.void_reason",
				"voting_seat.method",
				"voting_seat.state",
				// Empty for a row about one home. A trigger checks it.
				"vote_history.action",
				"vote_history.note",
				"vote_history.reason",
				// Names and the votes an entitlement carries.
				"vote_proxy.holder_name",
				"voting_authority.name",
				"voting_authority.role",
				"voting_seat.label",
				"voting_seat.votes",
			].sort(),
		);
		const seat = e.seatIds[0];
		const participate =
			"insert into vote_participation(seat_id,authority_id,channel,method,created_by) values ($1,$1,'paper',$2,$3)";
		for (const method of ["recorded", "outside"])
			await expect(
				pool.query(participate, [seat, method, e.registrar.userId]),
			).rejects.toThrow(/vote_participation_(method_fk|recorded)/);
		await expect(
			change(db, e.registrar, {
				action: "cast",
				id: e.id,
				seatId: seat,
				label: pilot.homes[0],
				authorityId: randomUUID(),
				channel: "paper",
				choices: [0],
				receivedAt: minutes(-1),
				note: "x",
				confirmed: true,
			}),
		).rejects.toThrow();
		for (const statement of [
			"update vote_contest set method='recorded'",
			"update voting_seat set method='recorded'",
			"update vote_ballot_issue set void_reason='chose Ann'",
			`insert into vote_history(contest_id,seat_id,action,note,created_by) select contest_id,id,'note','chose Ann',created_by from voting_seat limit 1`,
			`insert into vote_history(contest_id,seat_id,action,note,reason,created_by) select contest_id,id,'note','','chose Ann',created_by from voting_seat limit 1`,
		])
			await expect(pool.query(statement)).rejects.toThrow();
		// After a whole election the names of the nominees appear only in the
		// question and the result, in rows that name no home and no voter.
		const tables = Object.keys(await kit.census());
		const found: string[] = [];
		const names = pilot.question.options.map((option) => option.name);
		for (const table of tables) {
			const exists = await pool.query(
				"select to_regclass($1) as t, (select relkind from pg_class where oid=to_regclass($1)) as kind",
				[`"${table}"`],
			);
			if (exists.rows[0].kind !== "r") continue;
			const { rows } = await pool.query<{ row: string }>(
				`select to_jsonb(t)::text as row from "${table}" t`,
			);
			for (const { row } of rows) {
				if (!names.some((name) => row.includes(name))) continue;
				found.push(table);
				for (const secret of [
					...e.seatIds,
					...pilot.homes,
					...e.owners.flatMap((o) => [o.personId, o.propertyId, o.id]),
				])
					expect(row).not.toContain(secret);
			}
		}
		expect([...new Set(found)].sort()).toEqual(["vote_contest", "vote_tally"]);
	}));

it("carries the invented pilot from the voter list to the meeting record", () =>
	association(async (kit) => {
		const { db, root } = kit;
		const e = await election(kit, pilot.homes);
		await e.open();
		const online = e.seatIds.slice(0, pilot.online);
		const paper = e.seatIds.slice(pilot.online);
		const list = (a: typeof e.clerk, names: string, domain?: string) =>
			voterList(db, a, {
				id: e.id,
				names: names as "opaque",
				domain,
			});
		await expect(list(e.registrar, "opaque")).rejects.toThrow("online");
		await e.issue(online, "online");
		const lines = (text: string) => text.trim().split(/\r?\n/);
		const opaque = lines(await list(e.registrar, "opaque"));
		expect(opaque).toHaveLength(pilot.online);
		for (const line of opaque) expect(line).toMatch(/^,v-[0-9a-f]{10},1$/);
		// In the order of the identifiers, which says nothing about the street.
		expect(opaque).toEqual([...opaque].sort());
		expect(opaque.join()).not.toMatch(/Maple|Owner/);
		expect(
			lines(await list(e.registrar, "opaque", "ballots.example.test"))[0],
		).toMatch(/^(v-[0-9a-f]{10})@ballots\.example\.test,\1,1$/);
		expect(lines(await list(e.registrar, "address"))[0]).toBe(
			",1-Maple-Hollow-Road,1",
		);
		const key = lines(await list(e.registrar, "key"));
		expect(key).toHaveLength(pilot.online + 1);
		expect(key[1]).toMatch(/^v-[0-9a-f]{10},1 Maple Hollow Road,Owner 1,1$/);
		for (const other of [e.clerk, e.certifier])
			await expect(list(other, "opaque")).rejects.toThrow();
		// A replaced credential gets a new identifier. The old one is gone.
		const { seats } = await dashboard(db, e.registrar);
		const before = seats.find((s) => s.id === online[0])?.credential;
		expect(opaque.join()).toContain(before);
		await e.issue([online[0]], "online", "lost or not delivered");
		const next = (await list(e.registrar, "opaque")) as string;
		expect(next).not.toContain(before);
		expect(lines(next)).toHaveLength(pilot.online);

		await e.issue(paper, "paper");
		await e.back(online.slice(0, pilot.onlineBallots.length));
		await e.back(paper.slice(0, pilot.paperBallots.length));
		await e.lock();
		// The tellers add the rows of each nominee up and the paper to them.
		expect(answerSheet(pilot.question).totals(onlineResult())).toEqual([
			5, 6, 3, 1,
		]);
		const figures = certificateFigures();
		await e.certificate(figures);
		await e.confirm(e.certifier, (await e.pending()) ?? "");

		const { results: published, rows } = await workspace(db, e.registrar);
		expect(published).toMatchObject([
			{
				id: e.id,
				method: "outside",
				quorum: true,
				selected: ["Ben Birch", "Ann Alder", "Cora Cedar"],
				undecided: [],
			},
		]);
		const [listed] = await calendar(db, e.registrar);
		expect(listed.results).toEqual(published);
		// Nobody came to the meeting. Ten returned ballots count for its quorum.
		expect(rows[0].representedHomes).toBe(10);
		const pdf = await results(db, e.certifier, e.id);
		expect((await pdf?.arrayBuffer())?.byteLength).toBeGreaterThan(500);
		const minutes = await packet(db, e.registrar, e.meetingId, "pdf");
		expect((await minutes?.arrayBuffer())?.byteLength).toBeGreaterThan(500);

		// A member sees their own home and the published result, nothing else.
		const member = await e.resident(e.owners[0].personId);
		await db.insert(schema.accessGrants).values({
			userId: member.userId,
			role: "owner",
			action: "voting.cast",
			propertyId: e.owners[0].propertyId,
		});
		const own = await dashboard(db, member);
		expect(own.seats).toMatchObject([
			{
				id: online[0],
				voted: true,
				issued: true,
				issueId: null,
				returnedOn: null,
				credential: null,
			},
		]);
		expect(own.archive).toEqual([]);
		expect(own.certificates).toMatchObject([
			{ totals: figures.totals, evidenceId: null, enteredBy: null },
		]);
		expect(own.tally).toHaveLength(1);
		const stranger = await dashboard(db, await kit.operator([]));
		expect([
			stranger.contests,
			stranger.seats,
			stranger.certificates,
			stranger.tally,
		]).toEqual([[], [], [], []]);
		expect(await calendar(db, null)).toEqual([]);

		// The custody package has the register, the certificate and the file.
		const prepare = (a: typeof member) =>
			changeCustody(
				db,
				a,
				{
					kind: "prepare",
					scope: "voting",
					from: "2001-01-01",
					through: "2099-12-31",
				},
				root,
			);
		await expect(prepare(e.registrar)).rejects.toThrow();
		const saved = await prepare(e.certifier);
		const pack = unzipSync(
			new Uint8Array(
				await (await download(db, e.certifier, saved, root)).arrayBuffer(),
			),
		);
		const read = (name: string) =>
			JSON.parse(Buffer.from(pack[name]).toString());
		expect(read("contests.json")).toMatchObject([{ method: "outside" }]);
		expect(read("register.json")).toHaveLength(pilot.homes.length);
		expect(read("ballots.json")).toHaveLength(pilot.homes.length + 1);
		const [certificate] = read("certificates.json");
		expect(certificate).toMatchObject(figures);
		expect(
			Buffer.from(pack[`files/${certificate.evidenceId}`]).toString(),
		).toBe("signed");
		await expect(download(db, e.registrar, saved, root)).rejects.toThrow();
	}));

it("weighs each home and refuses a share nobody could work out", () =>
	association(async (kit) => {
		const { db } = kit;
		const votes = [3, 1, 1, 1];
		const homes = pilot.homes.slice(0, votes.length);
		const half = { numerator: 1, denominator: 2, comparison: "more than" };
		const unclear = await election(kit, homes, {
			question: resolution,
			votes,
			changes: { threshold: half },
		});
		await expect(unclear.open()).rejects.toThrow("different numbers of votes");
		await change(db, unclear.registrar, {
			action: "weigh",
			id: unclear.id,
			seatIds: unclear.seatIds,
			votes: 2,
		});
		await unclear.open();
		await expect(
			change(db, unclear.registrar, {
				action: "weigh",
				id: unclear.id,
				seatIds: unclear.seatIds,
				votes: 5,
			}),
		).rejects.toThrow();
		await unclear.issue(unclear.seatIds, "paper");
		await unclear.back(unclear.seatIds);
		await unclear.lock();
		const all = { issued: 4, returned: 4, spoiled: 0, abstained: 0 };
		await expect(
			unclear.certificate({ ...all, totals: [5, 4] }),
		).rejects.toThrow("9 votes");
		await unclear.certificate({ ...all, totals: [6, 2] });
		await unclear.confirm(unclear.certifier, (await unclear.pending()) ?? "");
		const [{ result }] = (await dashboard(db, unclear.certifier)).tally;
		expect(result).toMatchObject({ base: 8, winners: ["Yes"] });
	}));

it("spreads cumulative votes, holds the limit under load and leaves a tie to the chair", () =>
	association(async (kit) => {
		const { db, pool } = kit;
		const e = await election(kit, pilot.homes.slice(0, 4), {
			mode: "recorded",
			votes: [2],
		});
		await e.open();
		const cast = async (i: number, choices: number[]) => {
			const [who] = await db
				.select()
				.from(schema.votingAuthorities)
				.where(eq(schema.votingAuthorities.seatId, e.seatIds[i]));
			return change(db, e.registrar, {
				action: "cast",
				id: e.id,
				seatId: e.seatIds[i],
				label: pilot.homes[i],
				authorityId: who.id,
				channel: "paper",
				choices,
				receivedAt: minutes(-1),
				note: "Paper on file",
				confirmed: true,
			});
		};
		// Two votes carried times three seats is six.
		await expect(cast(0, [0, 0, 0, 0, 0, 0, 1])).rejects.toThrow();
		await expect(cast(1, [0, 0, 0, 1])).rejects.toThrow();
		const race = await Promise.allSettled([
			cast(0, [0, 0, 0, 1, 1, 1]),
			cast(0, [2, 2, 2, 2, 2, 2]),
			cast(0, [0]),
		]);
		expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		const stored = await db.select().from(schema.recordedVotes);
		expect(stored).toHaveLength(1);
		// The database counts again, whoever writes.
		for (const choices of ["{0,0,0,0,0,0,0}", "{9}", "{-1,0}", "{}"])
			await expect(
				pool.query("update recorded_vote set choices=$1", [choices]),
			).rejects.toThrow("more votes than the entitlement");
		await cast(1, [0, 0, 1]);
		await cast(2, [-1]);
		await pool.query(
			"update recorded_vote set choices='{0,0,0,1,1,1}' where participation_id=$1",
			[stored[0].participationId],
		);
		await cast(3, [1, 2, 3]);
		await e.lock();
		await change(db, e.clerk, { action: "count", id: e.id });
		const counted = (await dashboard(db, e.certifier)).tally[0].result;
		// Five votes for Ann, five for Ben, and one each for the third seat.
		expect(counted).toMatchObject({
			totals: [
				{ name: "Ann Alder", votes: 5 },
				{ name: "Ben Birch", votes: 5 },
				{ name: "Cora Cedar", votes: 1 },
				{ name: "Dan Dogwood", votes: 1 },
			],
			winners: ["Ann Alder", "Ben Birch"],
			tie: ["Cora Cedar", "Dan Dogwood"],
		});
		const decide = (a: typeof e.clerk, chosen: string[]) =>
			change(db, a, {
				action: "break tie",
				id: e.id,
				chosen,
				decidedBy: "Chair of the meeting",
				note: "Drew lots before the members",
			});
		await expect(decide(e.clerk, ["Dan Dogwood"])).rejects.toThrow();
		await expect(decide(e.certifier, ["Ann Alder"])).rejects.toThrow("tied");
		await expect(
			decide(e.certifier, ["Cora Cedar", "Dan Dogwood"]),
		).rejects.toThrow("Choose 1");
		await decide(e.certifier, ["Dan Dogwood"]);
		await expect(
			pool.query("update vote_tie_decision set chosen='{Cora Cedar}'"),
		).rejects.toThrow();
		await change(db, e.certifier, {
			action: "certify",
			id: e.id,
			note: "Checked",
		});
		expect((await workspace(db, e.registrar)).results).toMatchObject([
			{ selected: ["Ann Alder", "Ben Birch", "Dan Dogwood"], undecided: [] },
		]);
	}));

it("holds a past-due home for the registrar only if the contest asks for it", () =>
	association(async (kit) => {
		const { db, pool, chart } = kit;
		const books = await chart();
		const states = (standing?: string) =>
			election(kit, [`${randomUUID()} Elm`, `${randomUUID()} Elm`], {
				question: resolution,
				changes: standing ? { standing } : {},
			});
		const plain = await states();
		const owing = plain.owners[0].propertyId;
		const late = plain.owners[1].propertyId;
		const client = await pool.connect();
		try {
			await client.query("set session_replication_role=replica");
			await client.query(
				`insert into invoice(id,actor_id,fund_id,payer_id,property_id,issue_date,items,installments,total_cents,snapshot,fingerprint,entry_id,issued_at,pdf_key,pdf_hash)
 values (gen_random_uuid(),$1,$2,$3,$4,'2023-01-01','[]','[{"dueOn":"2023-02-01","cents":"100"}]',100,'{}',gen_random_uuid()::text,gen_random_uuid(),now(),'x','x')`,
				[kit.a.userId, books.fund.id, plain.owners[0].personId, owing],
			);
			// The other home owes only a late charge. Its installment comes later.
			await client.query(
				`with bill as (insert into invoice(id,actor_id,fund_id,payer_id,property_id,issue_date,items,installments,total_cents,snapshot,fingerprint,entry_id,issued_at,pdf_key,pdf_hash)
 values (gen_random_uuid(),$1,$2,$3,$4,'2023-01-01','[]','[{"dueOn":"2099-02-01","cents":"100"}]',100,'{}',gen_random_uuid()::text,gen_random_uuid(),now(),'y','y') returning id)
 insert into invoice_charge(actor_id,invoice_id,position,installment,cycle,revision,day,cents,entry_id) select $1,id,1,0,0,1,'2023-03-01',10,gen_random_uuid() from bill`,
				[kit.a.userId, books.fund.id, plain.owners[1].personId, late],
			);
		} finally {
			await client.query("set session_replication_role=default");
			client.release();
		}
		const state = async (standing?: string) => {
			const e = await states(standing);
			const rows = await db
				.select()
				.from(schema.votingSeats)
				.where(eq(schema.votingSeats.contestId, e.id));
			return [owing, late].map(
				(id) => rows.find((row) => row.propertyId === id)?.state,
			);
		};
		expect(await state()).toEqual(["eligible", "eligible"]);
		expect(await state("any")).toEqual(["eligible", "eligible"]);
		expect(await state("review")).toEqual(["contested", "contested"]);
	}));
