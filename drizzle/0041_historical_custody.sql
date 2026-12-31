CREATE TABLE "custody_hold" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" text NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" text NOT NULL,
	"released_by" text,
	"released_at" timestamp with time zone,
	"release_reason" text
);
--> statement-breakpoint
CREATE TABLE "custody_package" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" text NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"mailbox_id" uuid,
	"versions" uuid[] NOT NULL,
	"from_day" date NOT NULL,
	"through_day" date NOT NULL,
	"records" integer NOT NULL,
	"files" integer NOT NULL,
	"bytes" integer NOT NULL,
	"storage_key" text,
	"digest" text NOT NULL,
	"disposed_by" text,
	"disposed_at" timestamp with time zone,
	"disposition" text,
	CONSTRAINT "custody_package_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "custody_dates" CHECK ("custody_package"."through_day">="custody_package"."from_day"),
	CONSTRAINT "custody_mail" CHECK (("custody_package"."scope"='mail')=("custody_package"."mailbox_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "custody_policy" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" text NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"days" integer,
	"reason" text NOT NULL,
	CONSTRAINT "custody_policy_positive" CHECK ("custody_policy"."days">0)
);
--> statement-breakpoint
CREATE TABLE "archive_record" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"row" integer NOT NULL,
	"category" text NOT NULL,
	"external" text NOT NULL,
	"day" date NOT NULL,
	"label" text NOT NULL,
	"details" text NOT NULL,
	"attachment_id" uuid,
	"cents" bigint,
	"lot" text,
	"person" text,
	"property_id" uuid,
	"person_id" uuid,
	"vendor_id" uuid,
	"entry_id" uuid,
	"invoice_id" uuid,
	"receipt_id" uuid,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"resolution" text
);
--> statement-breakpoint
CREATE TABLE "migration_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"options" jsonb NOT NULL,
	"source_id" uuid NOT NULL,
	"segment" text NOT NULL,
	"financial" boolean NOT NULL,
	"snapshot" text NOT NULL,
	"totals" jsonb NOT NULL,
	CONSTRAINT "migration_run_snapshot_unique" UNIQUE("snapshot")
);
--> statement-breakpoint
ALTER TABLE "access_grant" DROP CONSTRAINT "access_readonly";--> statement-breakpoint
ALTER TABLE "invoice" ADD COLUMN "imported" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_receipt" ADD COLUMN "imported" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "custody_hold" ADD CONSTRAINT "custody_hold_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_hold" ADD CONSTRAINT "custody_hold_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_hold" ADD CONSTRAINT "custody_hold_released_by_user_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_package" ADD CONSTRAINT "custody_package_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_package" ADD CONSTRAINT "custody_package_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_package" ADD CONSTRAINT "custody_package_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_package" ADD CONSTRAINT "custody_package_disposed_by_user_id_fk" FOREIGN KEY ("disposed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_policy" ADD CONSTRAINT "custody_policy_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_policy" ADD CONSTRAINT "custody_policy_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_run_id_migration_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."migration_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_attachment_id_migration_source_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."migration_source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_receipt_id_billing_receipt_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."billing_receipt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_resolved_by_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_run" ADD CONSTRAINT "migration_run_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_run" ADD CONSTRAINT "migration_run_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_run" ADD CONSTRAINT "migration_run_source_id_migration_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."migration_source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "custody_hold_scope" ON "custody_hold" USING btree ("scope","released_at");--> statement-breakpoint
CREATE INDEX "custody_scope" ON "custody_package" USING btree ("scope","created_at");--> statement-breakpoint
CREATE INDEX "custody_mailbox" ON "custody_package" USING btree ("mailbox_id");--> statement-breakpoint
CREATE INDEX "custody_policy_scope" ON "custody_policy" USING btree ("scope","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "archive_identity" ON "archive_record" USING btree ("category","external");--> statement-breakpoint
CREATE INDEX "archive_person" ON "archive_record" USING btree ("person");--> statement-breakpoint
CREATE INDEX "archive_run" ON "archive_record" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "archive_attachment" ON "archive_record" USING btree ("attachment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "migration_segment" ON "migration_run" USING btree ("source_id","segment");--> statement-breakpoint
CREATE UNIQUE INDEX "migration_financial" ON "migration_run" USING btree ("financial") WHERE "migration_run"."financial";--> statement-breakpoint
ALTER TABLE "access_grant" ADD CONSTRAINT "access_readonly" CHECK ("access_grant"."role"!='accountant' or "access_grant"."action" in ('accounting.view','accounting.export','vendors.view','payables.view','custody.export'));