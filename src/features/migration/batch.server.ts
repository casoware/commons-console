import { type SQL, sql } from "drizzle-orm";
import { type Actor, can } from "../access/access-sql.server";
import type { Tx } from "../billing/context.server";
import type { originals } from "../billing/paper.server";
import { access, type grids, type store } from "./files.server";
import type { Created, Options, Outcome, Totals } from "./history-model";

export type Context = {
	tx: Tx;
	a: Actor;
	allowed: SQL<boolean>;
	options: Options;
	data: Awaited<ReturnType<typeof grids>>;
	files: typeof store;
	books: typeof originals;
	keys: string[];
	today: string;
	rehearsal: boolean;
	created: Created;
};
// What each kind of batch reports before anything is written. `signature`
// covers every record the result depends on.
export type Batch = {
	totals: Totals;
	rows: Outcome[];
	blockers: string[];
	// Facts the operator must accept before the batch applies.
	warnings?: string[];
	financial: boolean;
	signature: string;
	write: (runId: string) => Promise<void>;
};
export const empty = (): Totals => ({
	rows: 0,
	skipped: 0,
	lots: 0,
	people: 0,
	unowned: 0,
	counts: {},
	attachments: 0,
	debits: "0",
	credits: "0",
	invoices: "0",
	archived: "0",
});
export const nothing = (): Created => ({
	homes: [],
	people: [],
	links: [],
	recipients: [],
	choices: [],
	vendors: [],
	accounts: [],
	invoices: 0,
	credits: 0,
	payments: 0,
	entries: 0,
});
export const permission = (a: Actor, actions: string[]) =>
	sql<boolean>`(${sql.join(
		[access(a), ...actions.map((action) => can(a, action))],
		sql` and `,
	)})`;
export const add = (sum: string, cents: number) =>
	String(BigInt(sum) + BigInt(cents));
