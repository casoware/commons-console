import {
	type Actor,
	can,
	canQueued,
	type JobActor,
} from "#/features/access/access-sql.server";
export type Poster = Actor | (JobActor & { via: "schedule" });
export const permittedFor = (actor: Poster, action: string) =>
	"sessionId" in actor ? can(actor, action) : canQueued(actor, action);
