import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "#/env";
import * as schema from "./schema.ts";

// Start handlers and the Nitro worker are bundled separately. Share the
// production pool that Nitro closes after HTTP and job handlers drain.
const state = globalThis as typeof globalThis & {
	__commonsConsolePool?: Pool;
};
// Without just-in-time compilation: the access rules make queries long, and
// compiling one took longer than running it.
const createPool = () =>
	new Pool({ connectionString: env.DATABASE_URL, options: "-c jit=off" });
const client = state.__commonsConsolePool ?? createPool();
if (process.env.NODE_ENV === "production") state.__commonsConsolePool = client;
export const db = drizzle({ client, schema });
