import { z } from "zod";

// Why somebody is not in the list to invite, in the order it is checked.
export const obstacles = {
	address: "No email address. Record one under People",
	entity:
		"Not an individual. Record the person who acts for it, and invite them",
	shared: "Somebody else has the same address. Invite them at the home",
	mailbox: "Several people read this address. Invite them at the home",
	closed: "The account with this address is closed. Reopen it first",
} as const;
export type Obstacle = keyof typeof obstacles;
export const standings = {
	ready: "Can be invited",
	blocked: "Cannot be invited",
	invited: "Invited, not approved yet",
	access: "Has access",
} as const;
export type InviteState = keyof typeof standings;
export const invitePeople = z.strictObject({
	ids: z.array(z.uuid()).min(1).max(1000),
	expiresOn: z.iso.date(),
});
export type InvitePeople = z.input<typeof invitePeople>;
