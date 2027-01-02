import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { referenceTo } from "#/features/references/testing";
import { createPrivateFiles } from "#/lib/private-files.server";
import { associations } from "../migration/testing";
import type { Field } from "../site/input";
import { doubtful, mostWaiting } from "./abuse";
import { createIntake } from "./intake.server";
import { createQuarantine } from "./quarantine.server";
import { createReview } from "./review.server";

const association = associations();
const question = (type: Field["type"], label: string): Field => ({
	id: randomUUID(),
	type,
	label,
	required: type !== "file",
	when: null,
	choices: [],
});
type Kit = Parameters<Parameters<typeof association>[0]>[0];
async function desk({ db, operator, root }: Kit) {
	const reviewer = await operator(["forms.review"]);
	const clerk = await operator(["forms.assign"]);
	const outsider = await operator(["forms.review"]);
	await db
		.insert(s.accessGrants)
		.values({ role: "visitor", action: "site.view" });
	const text = question("paragraph", "Your question");
	const proof = question("file", "Picture");
	const [form] = await db
		.insert(s.publications)
		.values({
			familyId: randomUUID(),
			revision: 1,
			section: "form",
			title: "Ask the board",
			body: "",
			email: "",
			audience: "public",
			reviewerId: reviewer.userId,
			notify: [reviewer.userId],
			fields: [text, proof],
			createdBy: reviewer.userId,
			reviewedAt: new Date(),
			reviewedBy: reviewer.userId,
			publishedAt: new Date(0),
			publishedBy: reviewer.userId,
		})
		.returning();
	const folder = join(root, "forms");
	const files = createPrivateFiles(["forms"], folder);
	const told: string[] = [];
	const queue = async (_: unknown, id: string) => {
		told.push(`receipt ${id}`);
	};
	const alert = async (_: unknown, id: string) => {
		told.push(`alert ${id}`);
	};
	let clock = Date.now();
	const time = { step: 10_000 };
	const intake = createIntake(db, files, queue, alert, () => {
		clock += time.step;
		return clock;
	});
	async function send(
		answer = "May I paint my fence?",
		more: Record<string, string | File> = {},
		email = `${randomUUID()}@example.test`,
	) {
		const visitor = randomUUID();
		const open = await intake.open(null, form.id, visitor);
		if (!open) throw new Error("No form");
		const data = new FormData();
		data.set("payload", open.payload);
		data.set("signature", open.signature);
		data.set("website", "");
		data.set("receiptEmail", email);
		data.set(text.id, answer);
		for (const [key, value] of Object.entries(more)) data.set(key, value);
		const again = () =>
			intake.submit(
				null,
				new Request("https://example.test/api/forms", {
					method: "POST",
					body: data,
				}),
				visitor,
			);
		return { result: await again(), again };
	}
	return {
		reviewer,
		clerk,
		outsider,
		form,
		proof,
		folder,
		told,
		time,
		send,
		review: createReview(db, async () => {}, files),
		quarantine: createQuarantine(db, queue, alert, files),
	};
}

it("keeps a doubtful submission from everybody until a reviewer releases it", () =>
	association(async (kit) => {
		const { db } = kit;
		const d = await desk(kit);
		const file = new File(["%PDF-1.7\n%%EOF"], "fence.pdf", {
			type: "application/pdf",
		});
		const { result, again } = await d.send("Hello", {
			website: "https://robot.example.test",
			[d.proof.id]: file,
		});
		// The sender sees what every sender sees.
		if (!result.ok) throw new Error(result.message);
		const { id } = result.receipt;
		expect(await again()).toEqual(result);
		expect(await readdir(d.folder)).toHaveLength(1);
		// The reference on the receipt does not say that it waits.
		const reference = await referenceTo(db, id);
		expect(reference).toMatch(/^REQ-/);

		expect(d.told).toEqual([]);
		expect(await db.select().from(s.submissions)).toEqual([]);
		for (const actor of [d.reviewer, d.clerk, d.outsider]) {
			expect(await d.review.list(actor)).toEqual([]);
			await expect(d.review.detail(actor, id)).rejects.toThrow();
		}
		const [{ id: attachment }] = await db.select().from(s.formQuarantineFiles);
		await expect(
			d.review.file(
				d.reviewer,
				new Request(
					`https://example.test/api/submissions?ref=${await referenceTo(db, id)}&attachment=${await referenceTo(db, attachment)}`,
				),
			),
		).rejects.toThrow();

		// Only the reviewer reads it. Only the two who may decide can see it.
		expect(await d.quarantine.list(d.outsider)).toEqual([]);
		const [hidden] = await d.quarantine.list(d.clerk);
		expect(hidden).toMatchObject({
			canRead: false,
			receiptEmail: null,
			answers: [],
		});
		const [shown] = await d.quarantine.list(d.reviewer);
		expect(shown).toMatchObject({ id, canRead: true, reasons: ["trap"] });
		expect(shown.answers.map((a) => [a.label, a.value])).toEqual([
			["Your question", "Hello"],
			["Picture", "fence.pdf"],
		]);
		for (const action of ["release", "discard"] as const)
			await expect(
				d.quarantine.decide(d.outsider, id, action),
			).rejects.toThrow();
		expect(d.told).toEqual([]);

		// Two people decide at once. It is released once.
		const both = await Promise.allSettled([
			d.quarantine.decide(d.reviewer, id, "release"),
			d.quarantine.decide(d.clerk, id, "release"),
		]);
		expect(both.filter((one) => one.status === "fulfilled")).toHaveLength(1);
		expect(d.told).toEqual([`receipt ${id}`, `alert ${id}`]);
		expect(await referenceTo(db, id)).toBe(reference);
		const item = await d.review.detail(d.reviewer, id);
		expect(item.attachments.map((a) => a.name)).toEqual(["fence.pdf"]);
		expect(await d.quarantine.list(d.reviewer)).toEqual([]);
		expect(await db.select().from(s.formQuarantineFiles)).toEqual([]);
		expect(await again()).toEqual(result);
		expect(await readdir(d.folder)).toHaveLength(1);
	}));

it("removes what is discarded or waited too long, with its files", () =>
	association(async (kit) => {
		const d = await desk(kit);
		const file = () =>
			new File(["%PDF-1.7\n%%EOF"], "a.pdf", { type: "application/pdf" });
		const trap = { website: "x", [d.proof.id]: file() };
		const [first, second] = [
			await d.send("One", trap),
			await d.send("Two", trap),
		];
		if (!first.result.ok || !second.result.ok) throw new Error("Refused");
		await d.quarantine.decide(d.reviewer, first.result.receipt.id, "discard");
		expect(await readdir(d.folder)).toHaveLength(1);
		expect(await d.quarantine.expire()).toBe(0);
		await kit.db
			.update(s.formQuarantine)
			.set({ createdAt: sql`statement_timestamp()-interval '31 days'` });
		expect(await d.quarantine.expire()).toBe(1);
		expect(await readdir(d.folder)).toEqual([]);
		expect(await kit.db.select().from(s.submissions)).toEqual([]);
		expect(d.told).toEqual([]);
	}));

it("doubts speed and links, and says so to nobody but the reviewer", () =>
	association(async (kit) => {
		const d = await desk(kit);
		expect((await d.send()).result.ok).toBe(true);
		expect(d.told).toHaveLength(2);
		d.time.step = 500;
		expect((await d.send()).result.ok).toBe(true);
		d.time.step = 10_000;
		const links = "https://a.example www.b.example http://c.example <a href=x>";
		expect((await d.send(links)).result.ok).toBe(true);
		expect(d.told).toHaveLength(2);
		const rows = await d.quarantine.list(d.reviewer);
		expect(rows.map((row) => row.reasons).sort()).toEqual([
			["links"],
			["speed"],
		]);
		expect(
			doubtful({
				trap: false,
				seconds: 60,
				answers: [{ value: "www.a.example" }],
			}),
		).toEqual([]);
	}));

it("caps a form for a day and the messages to one address", () =>
	association(async (kit) => {
		const { db } = kit;
		const d = await desk(kit);
		await db
			.update(s.protectionSettings)
			.set({ limits: { daily: 5, inbox: 2 } });
		const same = "someone@example.test";
		const inbox = [];
		for (let i = 0; i < 3; i++)
			inbox.push((await d.send("Hello", {}, same)).result);
		expect(inbox.map((result) => result.ok)).toEqual([true, true, false]);
		expect(inbox[2]).toMatchObject({ wait: expect.any(Number) });
		const day = await Promise.all(Array.from({ length: 6 }, () => d.send()));
		const refused = day.map(({ result }) => result).filter((r) => !r.ok);
		expect(refused).toHaveLength(3);
		expect(refused[0]).toMatchObject({
			message: expect.stringContaining("Try again tomorrow"),
			wait: expect.any(Number),
		});
		expect(await db.select().from(s.submissions)).toHaveLength(5);
		const audited = await db
			.select()
			.from(s.auditEvents)
			.where(eq(s.auditEvents.action, "limit.reach"));
		expect(JSON.stringify(audited)).not.toContain(same);
	}));

it("keeps only so many doubtful submissions, and no endless form data", () =>
	association(async (kit) => {
		const { db } = kit;
		const d = await desk(kit);
		await db.insert(s.formQuarantine).values(
			Array.from({ length: mostWaiting }, () => ({
				nonce: randomUUID(),
				revisionId: d.form.id,
				receiptEmail: "a@example.test",
				answers: [],
				reasons: ["trap" as const],
			})),
		);
		expect((await d.send("Hello", { website: "x" })).result.ok).toBe(false);
		// Genuine visitors are not kept out by the robots.
		expect((await d.send()).result.ok).toBe(true);
		const many = Object.fromEntries(
			Array.from({ length: 200 }, (_, i) => [`extra-${i}`, "x"]),
		);
		expect((await d.send("Hello", many)).result.ok).toBe(false);
	}));
