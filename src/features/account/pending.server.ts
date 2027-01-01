import { createHash } from "node:crypto";
import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { db } from "#/db";
import { addressChanges, recoveries, verification } from "#/db/schema";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Better Auth stores a digest of these names and not the address. The kinds
// are the emailed codes that auth.ts asks for.
const codes = ["sign-in", "email-verification", "forget-password"];
const stored = (name: string) =>
	createHash("sha256").update(name).digest("base64url");

/**
 * Cancel every link, code and approval that is under way for an account at
 * this address. Pass the change that is being completed, if any, to keep it.
 */
export async function cancelPending(
	tx: Tx,
	userId: string,
	address: string,
	completing?: string,
) {
	const email = address.toLowerCase();
	await tx.delete(verification).where(
		or(
			eq(verification.value, userId),
			inArray(
				verification.identifier,
				codes.map((kind) => stored(`${kind}-otp-${email}`)),
			),
			// A sign-in link names its address in the stored value.
			sql`position(${`"email":${JSON.stringify(email)}`} in lower(${verification.value}))>0`,
		),
	);
	await tx
		.update(recoveries)
		.set({ cancelledAt: new Date() })
		.where(
			and(
				eq(recoveries.targetId, userId),
				isNull(recoveries.completedAt),
				isNull(recoveries.cancelledAt),
			),
		);
	await cancelAddressChange(tx, userId, completing);
}

export async function cancelAddressChange(
	tx: Tx,
	userId: string,
	except?: string,
) {
	await tx
		.update(addressChanges)
		.set({ cancelledAt: new Date() })
		.where(
			and(
				eq(addressChanges.userId, userId),
				isNull(addressChanges.confirmedAt),
				isNull(addressChanges.cancelledAt),
				except ? ne(addressChanges.id, except) : undefined,
			),
		);
}
