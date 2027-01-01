import {
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { getMeter } from "#/integrations/observability/runtime.server";
import { clientAddress } from "#/lib/client-address.server";
import { type Count, consume, type Database } from "./limiter.server";
import { type Rule, waitText } from "./model";

/** The only answer to a request over a limit, whichever limit it was. */
export const tooMany = (wait: number, message = waitText(wait)) =>
	Response.json(
		{ ok: false, message },
		{
			status: 429,
			headers: {
				"Cache-Control": "private, no-store",
				"Retry-After": String(wait),
			},
		},
	);

// Requests whose address nothing can name count together.
export const network = (request: Request) =>
	clientAddress(request) ?? "unknown";

/** Put the first refusal of a period on record, and count every one. */
export async function refused(
	database: Database,
	rule: Rule,
	address: string,
	{ first }: Count,
) {
	getMeter().createCounter("protection.limit.count").add(1, { rule });
	if (first)
		await appendAuditEvent(database, {
			actor: createAuditActor("visitor"),
			action: "limit.reach",
			subject: createAuditSubject("limit", rule),
			outcome: "limited",
			metadata: { address },
		});
}
/**
 * Count this request. Null lets it go on. Anything else is the answer. Without
 * an account the subject is the network the request came from.
 */
export async function admit(
	database: Database,
	rule: Rule,
	request: Request,
	userId?: string,
) {
	const address = network(request);
	const result = await consume(
		database,
		rule,
		userId ? `user:${userId}` : address,
	);
	if (result.allowed) return null;
	await refused(database, rule, address, result);
	return tooMany(result.wait);
}

/** The same for a server function, whose caller receives a thrown response. */
export async function gate(rule: Rule) {
	const { getRequest } = await import("@tanstack/react-start/server");
	const { db } = await import("#/db");
	const answer = await admit(db, rule, getRequest());
	// The page writes the text itself, from Retry-After. A body it does not read
	// would hold the connection open.
	if (answer) throw new Response(null, answer);
}

// The work for an address with an account and one without differs by a few
// milliseconds. Answer both at the same beat.
const beat = 250;
export async function steady<T>(
	work: () => Promise<T>,
	now = () => performance.now(),
	sleep = (ms: number) =>
		new Promise<void>((resolve) => {
			setTimeout(resolve, ms);
		}),
) {
	const start = now();
	try {
		return await work();
	} finally {
		const spent = now() - start;
		await sleep(Math.max(1, Math.ceil(spent / beat)) * beat - spent);
	}
}
