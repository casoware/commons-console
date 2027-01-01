import { db } from "#/db";
import { consume, forgive as reset } from "../protection/limiter.server";
import type { Rule } from "../protection/model";

// Limits for one account or address, whether or not it exists. `handleAuth`
// separately limits the network a request comes from.
const kinds = {
	mail: "inbox",
	confirm: "inbox",
	password: "account",
	code: "account",
	factor: "account",
} as const satisfies Record<string, Rule>;
type Kind = keyof typeof kinds;
export const ruleOf = (kind: Kind): Rule => kinds[kind];
const subject = (kind: Kind, of: string) => `${kind}:${of}`;

/** Count one attempt. Says whether it may go on, and how long to wait if not. */
export const count = (
	kind: Kind,
	of: string,
	database: Pick<typeof db, "select" | "insert"> = db,
) => consume(database, kinds[kind], subject(kind, of));
/** Count one attempt. False once the limit for this period is spent. */
export const attempt = async (kind: Kind, of: string, database = db) =>
	(await count(kind, of, database)).allowed;
export const forgive = (kind: Kind, of: string, database = db) =>
	reset(database, kinds[kind], subject(kind, of));
