import * as transferDatabaseSchema from "../db/schema";
import { env } from "../env";
import { createTransferStorage } from "../integrations/import-export/artifacts.server";
import { createTransferTransactions } from "../integrations/import-export/database.server";
import { createTransferJobs } from "../integrations/import-export/jobs.server";
import { createTransferRegistry } from "../integrations/import-export/registry.server";
import { createTransfers } from "../integrations/import-export/service.server";

// No record type uses queued transfers yet. The integration examples replace
// this file with their own definitions.
export const applicationTransfers = createTransfers({
	transaction: createTransferTransactions(
		() => env.DATABASE_URL,
		transferDatabaseSchema,
	),
	registry: createTransferRegistry([]),
	storage: createTransferStorage,
	enqueue: async (tx, transferId) =>
		(await import("../integrations/jobs/client.server")).sendJobInTransaction(
			tx,
			"import-export.run",
			{ transferId },
		),
	jobs: async () =>
		(await import("../integrations/jobs/client.server")).getJobsClient(),
});
export const referenceTransferJobs = createTransferJobs((id, attempt) =>
	applicationTransfers.run(id, attempt),
);
