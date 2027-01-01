import { getRequestHeaders } from "@tanstack/react-start/server";
import { PublicError } from "#/lib/public-error";
import { verifiedSession } from "../../lib/auth";

export async function currentUserId() {
	const session = await verifiedSession(getRequestHeaders());
	if (!session?.user) throw new PublicError("UNAUTHORIZED");
	return session.user.id;
}
