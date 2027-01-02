import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import * as s from "#/db/schema";
import { signedIn } from "../access/access-sql.server";
import { associations } from "../migration/testing";

const earlier = associations("_one_sign_in_message");

it("leaves nobody with an emailed second factor let in without one, or shut out", () =>
	earlier(async ({ db, operator, upgrade }) => {
		// An authenticator that works, one that was never confirmed, and none.
		const people = {
			director: { officer: true, verified: true },
			unfinished: { officer: true, verified: false },
			mailOnly: { officer: true, verified: undefined },
			resident: { officer: false, verified: undefined },
		};
		const made: Record<string, Awaited<ReturnType<typeof operator>>> = {};
		for (const [name, { officer, verified }] of Object.entries(people)) {
			const a = await operator(officer ? ["properties.view"] : []);
			made[name] = a;
			const own = eq(s.twoFactor.userId, a.userId);
			if (verified === undefined) await db.delete(s.twoFactor).where(own);
			else await db.update(s.twoFactor).set({ verified }).where(own);
		}
		const pending = async (value: string) => {
			const id = randomUUID();
			await db.insert(s.verification).values({
				id,
				identifier: id,
				value,
				expiresAt: new Date(Date.now() + 600_000),
			});
			return id;
		};
		await pending(
			JSON.stringify({ type: "magic-link", email: "ann@example.test" }),
		);
		const reset = await pending(made.director.userId);
		await db.execute(
			sql`insert into held_mail(id,kind,ref,recipients,subject,blocked) values(${randomUUID()},'account.link','ann@example.test',array['ann@example.test'],'Sign in',1)`,
		);
		const factor = () =>
			db
				.select()
				.from(s.twoFactor)
				.where(eq(s.twoFactor.userId, made.director.userId));
		const before = await factor();

		await upgrade();
		const after = async (name: string) => {
			const a = made[name];
			const [row] = await db
				.select({
					asked: s.user.twoFactorEnabled,
					// What every access check asks of the open session.
					open: signedIn(a),
				})
				.from(s.user)
				.where(eq(s.user.id, a.userId));
			return row;
		};
		expect(await after("director")).toEqual({ asked: true, open: true });
		expect(await factor()).toEqual(before);
		// No challenge that cannot be answered, and nothing opens before the setup.
		for (const name of ["unfinished", "mailOnly"])
			expect(await after(name)).toEqual({ asked: false, open: false });
		expect(await after("resident")).toEqual({ asked: false, open: true });
		expect(
			await db.select({ id: s.verification.id }).from(s.verification),
		).toEqual([{ id: reset }]);
		expect(await db.select({ kind: s.heldMail.kind }).from(s.heldMail)).toEqual(
			[{ kind: "account.signin" }],
		);
	}));
