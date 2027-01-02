import { randomUUID as uid } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { originals } from "../billing/paper.server";
import { allocateReceipt } from "../billing/settlement.server";
import { datesBetween } from "../meetings/dates.server";
import { associations } from "../migration/testing";
import { assignedWork, waiting } from "../overview/overview.server";
import { confirmSale, previewSale } from "../properties/transfer.server";
import {
	changeClosing,
	closingsFor,
	closingsNear,
	closingsOfHome,
	recordClosing,
} from "./closings.server";
import { digest } from "./notice.server";
import { desk, downloadStatement, processRequest } from "./processing.server";
import { createReview } from "./review.server";

const association = associations();
type Kit = Parameters<Parameters<typeof association>[0]>[0];
const inDays = (days: number) =>
	new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const handler = [
	"forms.assign",
	"forms.review",
	"closings.verify",
	"properties.view",
];

/** Two homes, the seller of the first, and a closing request with a fee. */
async function neighborhood({ db, a }: Kit) {
	const [home, other] = await db
		.insert(s.properties)
		.values(
			["18 Oak Drive", "20 Oak Drive"].map((streetAddress, i) => ({
				id: uid(),
				createdBy: a.userId,
				status: "active" as const,
				lotId: `L${i}`,
				streetAddress,
			})),
		)
		.returning();
	const [seller, buyer, payer] = await db
		.insert(s.people)
		.values(
			[
				["Ines Sample", "individual"] as const,
				["Omar Sample", "individual"] as const,
				["Riverbend Title", "entity"] as const,
			].map(([name, kind]) => ({ id: uid(), createdBy: a.userId, name, kind })),
		)
		.returning();
	const [link] = await db
		.insert(s.propertyRelationships)
		.values({
			id: uid(),
			role: "owner",
			propertyId: home.id,
			personId: seller.id,
			residence: "unknown",
			startsOn: "2020-01-01",
			createdBy: a.userId,
		})
		.returning();
	const [address, day, proof] = [uid(), uid(), uid()];
	const field = { required: false, choices: [], when: null };
	const now = new Date();
	const [form] = await db
		.insert(s.publications)
		.values({
			familyId: uid(),
			revision: 1,
			section: "form",
			title: "Closing information",
			body: "",
			email: "",
			audience: "public",
			template: "closing",
			fee: {
				rate: 15000,
				units: null,
				payer: "outside",
				due: "issue",
				unlock: "delivery",
			},
			fields: [
				{ ...field, id: address, type: "text", label: "Property address" },
				{ ...field, id: day, type: "date", label: "Expected closing" },
				{ ...field, id: proof, type: "file", label: "Evidence of authority" },
			],
			routeEveryone: true,
			createdBy: a.userId,
			reviewedAt: now,
			publishedAt: now,
		})
		.returning();
	const send = async (street: string, expected: string) => {
		const [sent] = await db
			.insert(s.submissions)
			.values({
				nonce: uid(),
				revisionId: form.id,
				routeEveryone: true,
				receiptEmail: "closer@example.test",
				answers: [
					{ field: address, value: street },
					{ field: day, value: expected },
				],
			})
			.returning();
		const [file] = await db
			.insert(s.submissionFiles)
			.values({
				submissionId: sent.id,
				field: proof,
				name: "Proof",
				storageKey: uid(),
				byteCount: 4,
				contentType: "application/pdf",
				sha256: "0".repeat(64),
			})
			.returning();
		return { id: sent.id, evidenceId: file.id };
	};
	return { home, other, seller, buyer, payer, link, send };
}
const told = (propertyId: string, expectedOn: string) => ({
	propertyId,
	expectedOn,
	reporter: "title",
	contact: "Lou Sample",
	email: "",
	phone: "",
	buyers: "Omar Sample",
	notes: "",
	threadId: null,
	matterId: null,
	units: "",
	another: false,
});

it("lets only those who handle closings record one, and shows it to those who may see them", () =>
	association(async (kit) => {
		const { db, operator } = kit;
		const { home, other, send } = await neighborhood(kit);
		const board = await operator(handler);
		const closing = told(home.id, inDays(5));
		// Each of the rights is needed.
		for (const right of ["forms.assign", "closings.verify", "properties.view"])
			await expect(
				recordClosing(
					db,
					await operator(handler.filter((one) => one !== right)),
					closing,
				),
			).rejects.toThrow("unavailable");
		expect(await db.select().from(s.submissions)).toHaveLength(0);

		const id = await recordClosing(db, board, closing);
		expect(await db.select().from(s.submissions)).toMatchObject([
			{ id, status: "submitted", userId: null, routeEveryone: true },
		]);
		// Nobody is told by email.
		expect(await db.select().from(s.formNotices)).toHaveLength(0);
		expect(await db.select().from(s.formAlerts)).toHaveLength(0);

		const range = { from: inDays(1), to: inDays(30) };
		const shown = async (rights: string[]) => {
			const person = await operator(rights);
			return [
				(await datesBetween(db, person, range)).map((row) => row.title),
				(await closingsFor(db, person)).map((row) => row.details?.contact),
				(await createReview(db).list(person)).map((row) => row.title),
				(await assignedWork(db, person)).closings.length,
			];
		};
		const title = "Closing of 18 Oak Drive";
		expect(await shown(["properties.view", "accounting.view"])).toEqual([
			[],
			[],
			[],
			0,
		]);
		expect(await shown(["forms.review"])).toEqual([
			[title],
			["Lou Sample"],
			["Home closing"],
			0,
		]);

		// The same home around the same day, recorded or sent with the form.
		await expect(
			recordClosing(db, board, { ...closing, expectedOn: inDays(20) }),
		).rejects.toThrow("already");
		await send("20 Oak Dr.", inDays(8));
		expect(
			await closingsNear(db, board, {
				propertyId: other.id,
				expectedOn: inDays(1),
			}),
		).toMatchObject([{ recorded: null, home: "20 Oak Drive" }]);
		await recordClosing(db, board, { ...closing, another: true });

		// Its day is over: whoever handles it is asked, until somebody answers.
		const change = (input: object, as = board) =>
			changeClosing(db, as, { id, ...input });
		const moved = {
			action: "reschedule",
			revision: 1,
			expectedOn: inDays(-2),
			reason: "The bank was early",
		};
		const reader = await operator(["forms.review"]);
		await expect(change(moved, reader)).rejects.toThrow("unavailable");
		await change(moved);
		await expect(change(moved)).rejects.toThrow("Somebody else");
		const asked = async (who = board) =>
			(await assignedWork(db, who)).closings.map((row) => row.id);
		expect(await asked()).toEqual([id]);
		expect(await asked(reader)).toEqual([]);
		await change({ action: "wait", revision: 2 });
		expect(await asked()).toEqual([]);
		expect((await waiting(db, board)).forms).toBe(3);
		await change({ action: "off", revision: 3, reason: "It fell through" });
		expect((await waiting(db, board)).forms).toBe(2);
		expect(await closingsOfHome(db, board, home.id)).toHaveLength(1);
	}));

it("corrects what was reported without ending the private link or sending anything", () =>
	association(async (kit) => {
		const { db, operator } = kit;
		const { home, other, send } = await neighborhood(kit);
		const board = await operator(handler);
		const closing = {
			...told(home.id, inDays(5)),
			email: "closer@example.test",
		};
		const id = await recordClosing(db, board, closing);
		const token = uid().replaceAll("-", "").repeat(2);
		await db.insert(s.formNotices).values({
			submissionId: id,
			version: 1,
			state: "accepted",
			attemptedAt: new Date(),
			followupDigest: digest(token),
			expiresAt: new Date(Date.now() + 60000),
		});
		const {
			propertyId: _home,
			expectedOn: _day,
			units: _units,
			another: _another,
			...reported
		} = closing;
		const edit = (input: object, as = board) =>
			changeClosing(db, as, {
				...reported,
				action: "details",
				id,
				revision: 1,
				unlink: [],
				...input,
			});
		const now = { email: "new@example.test", buyers: "Omar and Ines Sample" };
		for (const right of ["forms.assign", "closings.verify", "properties.view"])
			await expect(
				edit(now, await operator(handler.filter((one) => one !== right))),
			).rejects.toThrow("unavailable");
		await expect(
			edit({ id: (await send("20 Oak Drive", inDays(9))).id, revision: 0 }),
		).rejects.toThrow("came with the form");
		await edit(now);
		await expect(edit(now)).rejects.toThrow("Somebody else");

		expect(await closingsFor(db, board, id)).toMatchObject([
			{
				day: closing.expectedOn,
				details: {
					...now,
					contact: closing.contact,
					mailed: [{ address: closing.email, count: 1 }],
				},
			},
		]);
		expect(await closingsOfHome(db, board, other.id)).toHaveLength(1);
		// The contact still gets in, and sees nothing of the correction.
		const seen = await createReview(db).external({ token });
		expect(JSON.stringify(seen)).not.toContain("Omar");
		expect(await db.select().from(s.formNotices)).toHaveLength(1);
		expect(
			(await db.select().from(s.auditEvents)).filter(
				(row) => row.action === "closing.details",
			),
		).toHaveLength(1);
	}));

it.each(["recorded", "sent"] as const)(
	"takes a closing that was %s to a released statement and the new owner",
	(how) =>
		association(async (kit) => {
			const { db, operator, chart } = kit;
			const people = await neighborhood(kit);
			const { home, seller, buyer, payer, link } = people;
			const { fund, id: account } = await chart();
			const board = await operator([
				...handler,
				"accounting.view",
				"accounting.post",
				"accounting.correct",
				"closings.prepare",
				"closings.release",
				"properties.correct",
				"properties.transfer",
				"properties.invite",
			]);
			const day = inDays(-1);
			const { id, evidenceId } =
				how === "sent"
					? await people.send("18 Oak Drive", day)
					: {
							id: await recordClosing(db, board, told(home.id, day)),
							evidenceId: null,
						};
			const apply = (version: number, input: object) =>
				processRequest(db, board, { id, version, ...input }, async () => {});
			const verify = {
				kind: "verify",
				authority: "Called the title company back",
				evidenceId,
				propertyId: home.id,
				payerId: payer.id,
				route: "everyone",
			};
			if (how === "sent")
				await expect(
					apply(1, { ...verify, evidenceId: null }),
				).rejects.toThrow();
			else
				await expect(
					apply(1, { ...verify, propertyId: people.other.id }),
				).rejects.toThrow();
			await apply(1, verify);
			const invoiceId = await apply(2, {
				kind: "issue",
				accountId: account("4000"),
				fundId: fund.id,
				issue: "2025-03-01",
				due: null,
				payerId: payer.id,
				propertyId: home.id,
				confirmed: true,
			});
			const [issued] = await db.select().from(s.invoices);
			if (issued.pdfKey) await originals.deleteObject(issued.pdfKey);
			expect(issued).toMatchObject({
				id: invoiceId,
				totalCents: 15000,
				payerId: payer.id,
				propertyId: null,
			});
			const packet = await apply(2, {
				kind: "prepare",
				asOf: "2025-03-02",
				documents: [],
				notes: "",
			});
			const release = { kind: "release", packet, confirmed: true };
			await expect(apply(3, release)).rejects.toThrow();
			await db.transaction((tx) =>
				allocateReceipt(tx, board, {
					kind: "check",
					id: uid(),
					payerId: payer.id,
					invoiceIds: [invoiceId],
					fundId: fund.id,
					amount: 15000,
					receivedOn: "2025-03-02",
					reference: "Check 1",
				}),
			);
			await apply(3, release);
			expect((await desk(db, board, id)).history).toMatchObject([
				{ id: packet, releasedBy: board.userId },
			]);
			// The sender of a form has the link. Otherwise the board hands it over.
			const copy = downloadStatement(db, packet, null, board);
			if (how === "sent") await expect(copy).rejects.toThrow();
			else expect((await copy).status).toBe(200);

			expect((await assignedWork(db, board)).closings).toHaveLength(1);
			const { snapshot } = await previewSale(db, board, home.id);
			await confirmSale(
				db,
				board,
				{
					propertyId: home.id,
					snapshot,
					effective: day,
					sellers: [link.id],
					buyers: [buyer.id],
					reason: "Deed 12",
					followup: "",
					welcome: "Welcome",
					documents: [],
					expires: inDays(30),
					confirmed: true,
				},
				async () => {},
			);
			const owners = await db
				.select({
					person: s.propertyRelationships.personId,
					ends: s.propertyRelationships.endsOn,
				})
				.from(s.propertyRelationships)
				.where(eq(s.propertyRelationships.propertyId, home.id));
			expect(owners).toHaveLength(2);
			expect(owners).toContainEqual({ person: seller.id, ends: day });
			expect(owners).toContainEqual({ person: buyer.id, ends: null });
			// The transfer answers the question.
			expect((await assignedWork(db, board)).closings).toEqual([]);
			expect(await closingsFor(db, board, id)).toMatchObject([
				{ outcome: "closed", closedOn: day, transferred: true },
			]);
		}),
);
