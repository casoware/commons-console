import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import * as s from "#/db/schema";
import { command } from "../matters/input";
import { changeMatter } from "../matters/matters.server";
import { associations } from "../migration/testing";
import type { Actor } from "./access-sql.server";
import { changeAccount, listAccounts } from "./accounts.server";

const association = associations();
type Kit = Parameters<Parameters<typeof association>[0]>[0];
const quiet = async () => {};

async function administrator({ db, operator }: Kit, more: string[] = []) {
	const actor = await operator(["access.manage", ...more]);
	await db
		.update(s.session)
		.set({ verifiedAt: new Date() })
		.where(eq(s.session.id, actor.sessionId));
	return actor;
}
const rowOf = async ({ db }: Kit, a: Actor, id: string) =>
	(await listAccounts(db, a))?.accounts.find((row) => row.id === id);

it("requires matter access to end before an account closes, and refuses it after", () =>
	association(async (kit) => {
		const { db } = kit;
		const admin = await administrator(kit, ["matters.view", "matters.manage"]);
		const outsider = await administrator(kit);
		const adviser = await kit.operator(["documents.view"]);
		const close = (a: Actor) =>
			changeAccount(
				db,
				a,
				{
					action: "close",
					userId: adviser.userId,
					reason: "The engagement is over.",
				},
				quiet,
				quiet,
			);
		const matter = (input: unknown) =>
			changeMatter(db, admin, command.parse(input), quiet);
		const open = (title: string) =>
			matter({
				action: "open",
				details: {
					title,
					kind: "legal",
					sensitivity: "board",
					officeId: "",
					summary: "Example",
				},
			});
		const invite = (id: string, endsOn: string) =>
			matter({
				action: "invite",
				id,
				userId: adviser.userId,
				role: "Counsel",
				write: true,
				endsOn,
			});
		const id = await open("Street lights");
		await invite(id, "2100-01-01");
		// Access that ended on its last day is history and holds nothing.
		await db.insert(s.matterParties).values({
			actorId: admin.userId,
			matterId: await open("Old fence"),
			userId: adviser.userId,
			role: "Counsel",
			write: false,
			endsOn: "2020-01-01",
		});
		// The matter closes to them without another right, but is still theirs.
		await db
			.update(s.accessGrants)
			.set({ revokedAt: new Date() })
			.where(eq(s.accessGrants.userId, adviser.userId));

		const held = "The matter “Street lights” until Jan 1, 2100";
		expect((await rowOf(kit, admin, adviser.userId))?.holds).toEqual([held]);
		await expect(close(admin)).rejects.toThrow(held);
		// A title can name a debt. An administrator without the right learns
		// that there is a matter, and not which one.
		const list = await listAccounts(db, outsider);
		expect(
			list?.accounts.find((row) => row.id === adviser.userId)?.holds,
		).toEqual([expect.stringContaining("A matter that you cannot open")]);
		expect(JSON.stringify(list)).not.toContain("Street lights");
		await expect(close(outsider)).rejects.toThrow(
			/^(?!.*Street lights).*A matter that you cannot open/,
		);

		const [party] = await db
			.select()
			.from(s.matterParties)
			.where(eq(s.matterParties.matterId, id));
		await matter({ action: "remove", id, partyId: party.id });
		await close(admin);
		expect(
			await db
				.select()
				.from(s.matterParties)
				.where(eq(s.matterParties.userId, adviser.userId)),
		).toHaveLength(2);

		await expect(invite(id, "")).rejects.toThrow();
		const refused = (work: Promise<unknown>) =>
			expect(work).rejects.toMatchObject({
				cause: expect.objectContaining({ message: "The account is closed" }),
			});
		await refused(
			db
				.insert(s.matterParties)
				.values({
					actorId: admin.userId,
					matterId: id,
					userId: adviser.userId,
					role: "Counsel",
					write: false,
				})
				.execute(),
		);
		await refused(
			db
				.update(s.matterParties)
				.set({ userId: adviser.userId })
				.where(eq(s.matterParties.userId, adviser.userId))
				.execute(),
		);
		for (const action of ["matters.view", "matters.manage"])
			await refused(
				db
					.insert(s.accessGrants)
					.values({ userId: adviser.userId, role: "board", action })
					.execute(),
			);
	}));

it("says which addresses more than one person may read", () =>
	association(async (kit) => {
		const { db } = kit;
		const admin = await administrator(kit);
		const email = () => `${randomUUID()}@example.test`;
		const account = async (address: string) => {
			const id = randomUUID();
			await db.insert(s.user).values({ id, name: "Fixture", email: address });
			return id;
		};
		const roster = (
			address: string,
			name: string,
			kind: "individual" | "trust" = "individual",
		) =>
			db.insert(s.people).values({
				id: randomUUID(),
				name,
				kind,
				email: address.toUpperCase(),
				createdBy: admin.userId,
			});
		const [box, contact, sender, couple, two, twice, trust, own] = Array.from(
			{ length: 8 },
			email,
		);
		await db.insert(s.mailboxes).values({
			title: "Front desk",
			kind: "shared",
			address: box,
			actorId: admin.userId,
		});
		await db.update(s.association).set({ contactEmail: contact });
		vi.stubEnv("EMAIL_FROM_ADDRESS", sender.toUpperCase());
		await roster(couple, "Pat and Lee Aspen");
		await roster(two, "Ana Rivera");
		await roster(two, "Luis Rivera");
		await roster(twice, "Ivy Linden");
		await roster(twice, "Ivy M. Linden");
		await roster(trust, "Birch Family Trust", "trust");
		// A trustee's own address is not shared because the trust uses it too.
		await roster(own, "Theo Birch");
		await roster(own, "Theo Birch Trust", "trust");
		const expected = [
			[box, "Also the shared mailbox Front desk"],
			[contact, "Also the association’s contact address"],
			[sender, "Also the address this application sends mail from"],
			[couple, "Given for a home: on the roster for Pat Aspen and Lee Aspen"],
			[two, "Given for a home: on the roster for Ana Rivera and Luis Rivera"],
			[twice, null],
			[trust, "On the roster for a trust or an organization"],
			[own, null],
		] as const;
		try {
			for (const [address, warning] of expected)
				expect(
					(await rowOf(kit, admin, await account(address)))?.warnings,
				).toEqual(warning ? [warning] : []);
		} finally {
			vi.unstubAllEnvs();
		}
	}));
