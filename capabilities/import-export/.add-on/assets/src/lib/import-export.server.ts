import * as transferDatabaseSchema from "../db/schema";
import { createTransferStorage } from "../integrations/import-export/artifacts.server";
import { createTransferTransactions } from "../integrations/import-export/database.server";
import { createTransferJobs } from "../integrations/import-export/jobs.server";
import { createTransferRegistry } from "../integrations/import-export/registry.server";
import { createTransfers } from "../integrations/import-export/service.server";
import { TransferError } from "../integrations/import-export/validation";
// Register reviewed application definitions and resolve current scope permission here.
export const applicationTransfers = createTransfers({
	transaction: createTransferTransactions(() => {
		if (!process.env.DATABASE_URL) throw new TransferError("configuration");
		return process.env.DATABASE_URL;
	}, transferDatabaseSchema),
	registry: createTransferRegistry([]),
	storage: createTransferStorage,
	jobs: async () =>
		(await import("../integrations/jobs/client.server")).getJobsClient(),
	enqueue: async (tx, transferId) =>
		(await import("../integrations/jobs/client.server")).sendJobInTransaction(
			tx,
			"import-export.run",
			{ transferId },
		),
});
export const referenceTransferJobs = createTransferJobs((id, attempt) =>
	applicationTransfers.run(id, attempt),
);
