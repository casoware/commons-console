import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { and, eq, isNull } from "drizzle-orm";
import {
	accessGrants,
	offices,
	payableAuthority,
	user,
	vendorConflicts,
	vendorPrivate,
	vendors,
} from "#/db/schema";
import { env } from "#/env";
import { type Actor, under } from "../access/access-sql.server";
import { needsRight } from "../access/rights";
import { type Command, confidential } from "./input";
import { audit, author, ensure, lock, rights, type Tx } from "./rights.server";

export async function readPrivate(tx: Tx, a: Actor, id: string) {
	const granted = rights(a).private;
	const [vendor] = await tx
		.select({ id: vendors.id })
		.from(vendors)
		.where(and(granted, eq(vendors.id, id)));
	if (!vendor) return null;
	const [row] = await tx
		.select()
		.from(vendorPrivate)
		.where(and(granted, eq(vendorPrivate.vendorId, id)));
	await audit(tx, under(a, "vendors.private"), "private.read", id);
	if (!row) return { revision: 0, tax: "", payment: "", remittance: "" };
	const data = JSON.parse(
		await symmetricDecrypt({
			key: env.BETTER_AUTH_SECRET,
			data: row.encrypted,
		}),
	);
	ensure(data.vendorId === id);
	return { revision: row.revision, ...confidential.parse(data.details) };
}
type Change = Extract<
	Command,
	{
		action:
			| "profile"
			| "archive"
			| "private"
			| "authority"
			| "conflict"
			| "clear";
	}
>;
export async function directory(tx: Tx, a: Actor, input: Change) {
	a = under(a, "vendors.correct");
	const { edit, manage, conflict, changePrivate } = rights(a);
	if (input.action === "profile" || input.action === "archive") {
		await lock(tx, edit);
		const current = input.action === "archive" ? input : input.record;
		const profile =
			input.action === "archive" ? { active: input.active } : input.profile;
		if ("responsibleOfficeId" in profile && profile.responsibleOfficeId) {
			const [office] = await tx
				.select({ id: offices.id })
				.from(offices)
				.where(
					and(
						edit,
						eq(offices.id, profile.responsibleOfficeId),
						eq(offices.kind, "officer"),
					),
				);
			ensure(office);
		}
		const [result] = current
			? await tx
					.update(vendors)
					.set({ ...profile, revision: current.revision + 1 })
					.where(
						and(
							edit,
							eq(vendors.id, current.id),
							eq(vendors.revision, current.revision),
						),
					)
					.returning({ id: vendors.id })
			: await tx
					.insert(vendors)
					.values((input as Extract<Command, { action: "profile" }>).profile)
					.returning({ id: vendors.id });
		ensure(result);
		await audit(
			tx,
			a,
			input.action === "archive" && input.active ? "restore" : input.action,
			result.id,
		);
		return result.id;
	}
	if (input.action === "private") {
		await lock(tx, changePrivate);
		const [vendor] = await tx
			.select({ id: vendors.id })
			.from(vendors)
			.where(and(changePrivate, eq(vendors.id, input.id)));
		ensure(vendor);
		const encrypted = await symmetricEncrypt({
			key: env.BETTER_AUTH_SECRET,
			data: JSON.stringify({ vendorId: input.id, details: input.details }),
		});
		const [record] = input.revision
			? await tx
					.update(vendorPrivate)
					.set({ encrypted, revision: input.revision + 1 })
					.where(
						and(
							changePrivate,
							eq(vendorPrivate.vendorId, input.id),
							eq(vendorPrivate.revision, input.revision),
						),
					)
					.returning({ id: vendorPrivate.vendorId })
			: await tx
					.insert(vendorPrivate)
					.values({ encrypted, vendorId: input.id })
					.onConflictDoNothing()
					.returning({ id: vendorPrivate.vendorId });
		ensure(record);
		await audit(tx, a, "private.update", record.id);
		return record.id;
	}
	if (input.action === "conflict") {
		await lock(tx, conflict, needsRight("vendors.correct"));
		const [person] = await tx
			.select({ id: user.id })
			.from(user)
			.where(and(conflict, eq(user.id, input.userId)));
		ensure(person);
		const [record] = await tx
			.insert(vendorConflicts)
			.values({ vendorId: input.vendorId, userId: person.id, ...author(a) })
			.returning({ id: vendorConflicts.id });
		await audit(tx, a, "conflict.add", record.id, "conflict");
		return record.id;
	}
	await lock(tx, manage, needsRight("access.manage"));
	if (input.action === "authority") {
		const { grantId, maximum, enabled, allowPreparer, revision } = input;
		const [grant] = await tx
			.select({ id: accessGrants.id })
			.from(accessGrants)
			.where(
				and(
					manage,
					eq(accessGrants.id, grantId),
					eq(accessGrants.action, "accounting.approve"),
					isNull(accessGrants.revokedAt),
				),
			);
		ensure(grant);
		const fields = { maximum, allowPreparer, enabled, revision: revision + 1 };
		const [record] = revision
			? await tx
					.update(payableAuthority)
					.set(fields)
					.where(
						and(
							manage,
							eq(payableAuthority.grantId, grantId),
							eq(payableAuthority.revision, revision),
						),
					)
					.returning({ id: payableAuthority.grantId })
			: await tx
					.insert(payableAuthority)
					.values({ grantId, ...fields })
					.onConflictDoNothing()
					.returning({ id: payableAuthority.grantId });
		ensure(record);
		await audit(tx, a, "authority", grantId, "grant", fields);
		return grantId;
	}
	const [record] = await tx
		.update(vendorConflicts)
		.set({ resolvedAt: new Date() })
		.where(
			and(
				manage,
				eq(vendorConflicts.id, input.id),
				isNull(vendorConflicts.resolvedAt),
			),
		)
		.returning({ id: vendorConflicts.id });
	ensure(record);
	await audit(tx, a, "conflict.clear", record.id, "conflict");
	return record.id;
}
