import { getRequestHeaders } from "@tanstack/react-start/server";
import { verifiedSession } from "../../lib/auth";

export async function currentUserId() {
	const session = await verifiedSession(getRequestHeaders());
	if (!session?.user) throw new Error("UNAUTHORIZED");
	return session.user.id;
}
