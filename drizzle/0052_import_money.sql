ALTER TABLE "archive_record" ADD COLUMN "group_key" text;--> statement-breakpoint
ALTER TABLE "archive_record" ADD COLUMN "billed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "archive_record" ADD COLUMN "open_cents" bigint;--> statement-breakpoint
ALTER TABLE "archive_record" ADD COLUMN "payer_name" text;--> statement-breakpoint
ALTER TABLE "archive_record" ADD COLUMN "ledger_id" uuid;--> statement-breakpoint
ALTER TABLE "archive_record" ADD COLUMN "ledger_basis" text;--> statement-breakpoint
ALTER TABLE "bank_reconciliation" ADD COLUMN "basis" text;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_ledger_id_archive_record_id_fk" FOREIGN KEY ("ledger_id") REFERENCES "public"."archive_record"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "archive_ledger" ON "archive_record" USING btree ("ledger_id");--> statement-breakpoint
CREATE INDEX "archive_invoice" ON "archive_record" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "archive_receipt" ON "archive_record" USING btree ("receipt_id");--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_ledger_basis" CHECK (("archive_record"."ledger_id" is null)=("archive_record"."ledger_basis" is null));--> statement-breakpoint
-- Hand-written. Earlier imports kept the name of a payer without a matching
-- person only in the details. Residents may see a payment that names nobody, so
-- these rows must say that they name somebody.
UPDATE "archive_record" SET "payer_name" = substr("details", 9) WHERE "category" = 'payment' AND "person_id" IS NULL AND "details" LIKE 'Paid by _%';--> statement-breakpoint
-- A file with its own details column kept those and dropped the unknown payer. If
-- the batch read a payer column, the row may have named somebody, so it says so.
UPDATE "archive_record" SET "payer_name" = 'A payer in the source file' FROM "migration_run" WHERE "migration_run"."id" = "archive_record"."run_id" AND "archive_record"."category" = 'payment' AND "archive_record"."person_id" IS NULL AND "archive_record"."payer_name" IS NULL AND "archive_record"."details" <> '' AND "migration_run"."options"->'plan'->'mapping' ? 'payer';
-- End of hand-written block.
