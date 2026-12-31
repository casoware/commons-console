CREATE TABLE "billing_logo" (
	"digest" text PRIMARY KEY NOT NULL,
	"storage_key" text NOT NULL,
	CONSTRAINT "billing_logo_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD COLUMN "adjustment" jsonb;--> statement-breakpoint
ALTER TABLE "processor_movement" ADD COLUMN "recovery_delta" bigint;--> statement-breakpoint
ALTER TABLE "processor_movement" ADD COLUMN "receipt_recovery" bigint;--> statement-breakpoint
ALTER TABLE "processor_movement" ADD COLUMN "review" jsonb;