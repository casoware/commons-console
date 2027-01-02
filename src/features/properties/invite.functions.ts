import { createServerFn } from "@tanstack/react-start";
import { invitePeople } from "./invite";

export const readInvitable = createServerFn({ method: "POST" }).handler(
	async () => {
		const { request } = await import("./request.server");
		const { listInvitable } = await import("./invitations.server");
		const { db } = await import("#/db");
		return request((_, a) => listInvitable(db, a));
	},
);
export const sendInvitations = createServerFn({ method: "POST" })
	.validator(invitePeople)
	.handler(async ({ data }) => {
		const { request } = await import("./request.server");
		const { invitePersons } = await import("./invitations.server");
		const { db } = await import("#/db");
		return request((_, a) => invitePersons(db, a, data));
	});
