import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { db } from "#/db";
import { user } from "#/db/schema";
import {
	applicationPolicy,
	personalPolicyContext,
} from "#/lib/application-policy.server";
import { insertProjectInTransaction } from "./project-write.server";
import { findProjectsForOwner, insertProjectForOwner } from "./projects.server";

const owner = `policy-owner-${randomUUID()}`,
	other = `policy-other-${randomUUID()}`,
	tenant = `policy-tenant-${randomUUID()}`;
beforeAll(async () => {
	await db.insert(user).values(
		[owner, other].map((id) => ({
			id,
			name: "Policy fixture",
			email: `${id}@example.test`,
		})),
	);
});
afterAll(async () => {
	await db.delete(user).where(inArray(user.id, [owner, other]));
});
test("personal scope and resource identity remain mandatory for personal project access", async () => {
	const own = personalPolicyContext(owner);
	expect(
		await applicationPolicy.can(db, own, "projects.read", { ownerId: owner }),
	).toBe(true);
	expect(
		await applicationPolicy.can(db, own, "projects.read", { ownerId: other }),
	).toBe(false);
	expect(
		await applicationPolicy.can(
			db,
			{ userId: owner, scope: { kind: "tenant", id: tenant } },
			"projects.read",
			{ ownerId: owner },
		),
	).toBe(false);
	await expect(findProjectsForOwner(other, own)).rejects.toMatchObject({
		code: "forbidden",
	});
	await expect(
		insertProjectForOwner(
			other,
			{ name: "Denied", description: null },
			undefined,
			own,
		),
	).rejects.toMatchObject({ code: "forbidden" });
});
test("shared Project writer rejects wrong owners and machine restrictions in its caller transaction", async () => {
	await expect(
		db.transaction((tx) =>
			insertProjectInTransaction(
				tx,
				other,
				{ name: "Denied shared write", description: null },
				undefined,
				personalPolicyContext(owner),
			),
		),
	).rejects.toMatchObject({ code: "forbidden" });
	await expect(
		db.transaction((tx) =>
			insertProjectInTransaction(
				tx,
				owner,
				{ name: "Denied machine write", description: null },
				undefined,
				{ ...personalPolicyContext(owner), credentialAllows: () => false },
			),
		),
	).rejects.toMatchObject({ code: "forbidden" });
});
