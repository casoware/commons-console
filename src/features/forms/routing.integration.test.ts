import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { createPrivateFiles } from "#/lib/private-files.server";
import { type Actor, readActor } from "../access/access.server";
import { associations } from "../migration/testing";
import type { Field } from "../site/input";
import { createIntake } from "./intake.server";
import { createReview } from "./review.server";
import { destinations, resolveRoute, reviewers } from "./routing.server";

const association = associations();
type Kit = Parameters<Parameters<typeof association>[0]>[0];
const text: Field = {
	id: randomUUID(),
	type: "paragraph",
	label: "Your question",
	required: true,
	when: null,
	choices: [],
};

// A board of two directors, a clerk in another office who may review as well,
// and a resident. Everybody but the resident acts for the offices they hold.
async function board({ db, operator, resident, root, a }: Kit) {
	const office = async (title: string, kind: "officer" | "committee") => {
		const [row] = await db
			.insert(s.offices)
			.values({ title, kind })
			.returning();
		await db.insert(s.accessGrants).values({
			role: kind,
			action: "forms.review",
			officeId: row.id,
		});
		return row.id;
	};
	const boardId = await office("Board of Directors", "committee");
	const clerkId = await office("Clerk", "officer");
	const member = async (officeId: string) => {
		const person = await operator([]);
		const [term] = await db
			.insert(s.officeTerms)
			.values({ officeId, userId: person.userId, startsAt: new Date(0) })
			.returning();
		await db
			.insert(s.sessionOffice)
			.values({ sessionId: person.sessionId, officeId: null });
		return { ...person, termId: term.id, actor: () => readActor(db, person) };
	};
	const one = await member(boardId);
	const two = await member(boardId);
	const clerk = await member(clerkId);
	const editor = await operator(["forms.manage", "forms.assign"]);
	const personId = randomUUID();
	const propertyId = randomUUID();
	await db.insert(s.people).values({
		id: personId,
		name: "Ana Rivera",
		kind: "individual",
		createdBy: a.userId,
	});
	await db.insert(s.properties).values({
		id: propertyId,
		lotId: "1",
		streetAddress: "1 Maple Hollow",
		status: "active",
		createdBy: a.userId,
	});
	await db.insert(s.propertyRelationships).values({
		id: randomUUID(),
		propertyId,
		personId,
		role: "owner",
		residence: "resident",
		startsOn: "2020-01-01",
		createdBy: a.userId,
	});
	const owner = await resident(personId);
	await db.insert(s.accessGrants).values({
		userId: owner.userId,
		role: "owner",
		action: "forms.submit",
		propertyId,
	});
	const files = createPrivateFiles(["forms"], join(root, "forms"));
	const told: string[][] = [];
	const alert = async (_: unknown, _id: string, users: string[]) => {
		told.push([...users].sort());
	};
	let clock = Date.now();
	const intake = createIntake(
		db,
		files,
		async () => {},
		alert,
		() => {
			clock += 10_000;
			return clock;
		},
	);
	async function send(route: string) {
		const [form] = await db
			.insert(s.publications)
			.values({
				familyId: randomUUID(),
				revision: 1,
				section: "form",
				title: "Ask the board",
				body: "",
				email: "",
				audience: "owner",
				...(await resolveRoute(db, editor, route, "forms.manage")),
				notify: [],
				fields: [text],
				createdBy: editor.userId,
				reviewedAt: new Date(),
				reviewedBy: editor.userId,
				publishedAt: new Date(0),
				publishedBy: editor.userId,
			})
			.returning();
		const open = await intake.open(owner, form.id, null);
		if (!open) throw new Error("No form");
		const data = new FormData();
		data.set("payload", open.payload);
		data.set("signature", open.signature);
		data.set(text.id, "May I paint my fence?");
		const result = await intake.submit(
			owner,
			new Request("https://example.test/api/forms", {
				method: "POST",
				body: data,
			}),
			null,
		);
		expect(result.ok).toBe(true);
		const [row] = await db
			.select()
			.from(s.submissions)
			.where(eq(s.submissions.revisionId, form.id));
		return row;
	}
	const review = createReview(db, async () => {}, files, alert);
	const row = async (id: string, actor: Actor) =>
		(await review.list(actor)).find((item) => item.id === id);
	return {
		boardId,
		clerkId,
		one,
		two,
		clerk,
		editor,
		owner,
		told,
		send,
		review,
		row,
	};
}

it("shows a form routed to an office to exactly the people who hold it now", () =>
	association(async (kit) => {
		const { db, operator } = kit;
		const b = await board(kit);
		expect(
			(await destinations(db, b.editor, "forms.manage")).map((d) => d.label),
		).toEqual(
			expect.arrayContaining([
				"Everyone who may review submissions",
				"Office · Board of Directors",
				"Office · Clerk",
			]),
		);
		const sent = await b.send(`office:${b.boardId}`);
		expect(b.told).toEqual([[b.one.userId, b.two.userId].sort()]);
		const sees = async (person: { actor: () => Promise<Actor> }) =>
			(await b.row(sent.id, await person.actor()))?.canRead ?? false;
		expect(await sees(b.one)).toBe(true);
		expect(await sees(b.two)).toBe(true);
		// The right to review in another office does not reach it.
		expect(await sees(b.clerk)).toBe(false);
		// A director leaves, and a successor finds the submission there.
		await db
			.update(s.officeTerms)
			.set({ revokedAt: sql`now()` })
			.where(eq(s.officeTerms.id, b.two.termId));
		expect(await sees(b.two)).toBe(false);
		const next = await operator([]);
		await db.insert(s.officeTerms).values({
			officeId: b.boardId,
			userId: next.userId,
			startsAt: new Date(0),
		});
		await db
			.insert(s.sessionOffice)
			.values({ sessionId: next.sessionId, officeId: b.boardId });
		expect(await sees({ actor: () => readActor(db, next) })).toBe(true);
		const now = await reviewers(db, sent);
		expect(now.map((row) => row.id).sort()).toEqual(
			[b.one.userId, next.userId].sort(),
		);
	}));

it("opens a form for everyone to all who may review, whatever their office", () =>
	association(async (kit) => {
		const { db, operator } = kit;
		const b = await board(kit);
		const personal = await operator(["forms.review"]);
		const outsider = await operator(["forms.manage"]);
		const sent = await b.send("everyone");
		const all = [b.one, b.two, b.clerk, personal].map((p) => p.userId).sort();
		expect(b.told).toEqual([all]);
		expect((await reviewers(db, sent)).map((row) => row.id).sort()).toEqual(
			all,
		);
		for (const person of [b.one, b.two, b.clerk])
			expect((await b.row(sent.id, await person.actor()))?.canRead).toBe(true);
		expect((await b.row(sent.id, personal))?.canRead).toBe(true);
		expect(await b.row(sent.id, outsider)).toBeUndefined();
		// The sender reads their own submission, and not who deals with it.
		const own = await b.row(sent.id, b.owner);
		expect(own).toMatchObject({ canTake: false, handler: null, route: null });
	}));

it("shows one person as handling a submission, also when two take it at once", () =>
	association(async (kit) => {
		const { db } = kit;
		const b = await board(kit);
		const sent = await b.send(`office:${b.boardId}`);
		const [one, two] = [await b.one.actor(), await b.two.actor()];
		const take = (actor: Actor, handler = "") =>
			b.review.apply(actor, {
				action: "take",
				id: sent.id,
				version: sent.version,
				handler,
			});
		const race = await Promise.allSettled([take(one), take(two)]);
		expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		const first = race[0].status === "fulfilled" ? one : two;
		const other = first === one ? two : one;
		const shown = await b.row(sent.id, other);
		expect(shown).toMatchObject({
			canTake: true,
			canRead: true,
			handler: { id: first.userId },
		});
		await expect(take(await b.clerk.actor(), first.userId)).rejects.toThrow();
		await expect(take(b.owner, first.userId)).rejects.toThrow();
		// Taking it over names the person the screen showed.
		await take(other, first.userId);
		const release = (actor: Actor) =>
			b.review.apply(actor, {
				action: "release",
				id: sent.id,
				version: sent.version,
				handler: actor.userId,
			});
		await expect(release(first)).rejects.toThrow();
		await release(other);
		// An answer takes it, without another step.
		await b.review.apply(first, {
			action: "request",
			id: sent.id,
			version: sent.version,
			message: "Which color?",
		});
		expect((await b.row(sent.id, other))?.handler?.id).toBe(first.userId);
		const events = await db
			.select()
			.from(s.formEvents)
			.where(eq(s.formEvents.submissionId, sent.id));
		expect(events.every((event) => event.officeId === b.boardId)).toBe(true);
		// The sender sees that the board asked, and none of the hand-overs.
		const own = await b.review.detail(b.owner, sent.id);
		const kinds = JSON.stringify(own.history);
		expect(kinds).toContain("request");
		expect(kinds).not.toContain('"take"');
		expect(kinds).not.toContain('"release"');
		// A new route starts over and tells the new people.
		const current = await b.row(sent.id, b.editor);
		await b.review.apply(b.editor, {
			action: "assign",
			id: sent.id,
			version: current?.version ?? 0,
			route: `office:${b.clerkId}`,
			dueOn: "",
		});
		expect(b.told.at(-1)).toEqual([b.clerk.userId]);
		expect(await b.row(sent.id, one)).toBeUndefined();
		expect(await b.row(sent.id, await b.clerk.actor())).toMatchObject({
			canRead: true,
			handler: null,
		});
	}));
