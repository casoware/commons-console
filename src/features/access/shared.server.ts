import { and, eq, type SQL } from "drizzle-orm";
import { sharedAddresses } from "../outbound/schema";
import type { Database } from "../properties/access.server";
import { RegisterError } from "../properties/access.server";

/** The address needs a confirmation. The form asks and sends it again. */
export class SharedAddress extends RegisterError {}

// Signing in with the address is all an account needs, so an account on a shared
// address belongs to everybody who reads it.
export async function askShared(
	reader: Pick<Database, "select">,
	rights: SQL | undefined,
	email: string,
	confirmed: boolean,
) {
	if (confirmed) return;
	const [marked] = await reader
		.select({ address: sharedAddresses.address })
		.from(sharedAddresses)
		.where(and(rights, eq(sharedAddresses.address, email.toLowerCase())));
	if (marked)
		throw new SharedAddress(
			`${marked.address} is marked as a shared address. Everybody who reads it could sign in to this account.`,
		);
}
