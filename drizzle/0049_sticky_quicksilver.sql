CREATE TABLE "migration_opening" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"strategy" text NOT NULL,
	"cutover" date NOT NULL,
	"agreement" text NOT NULL,
	"controls" jsonb NOT NULL,
	CONSTRAINT "migration_opening_single" CHECK ("migration_opening"."singleton")
);
--> statement-breakpoint
ALTER TABLE "migration_run" DROP CONSTRAINT "migration_run_snapshot_unique";--> statement-breakpoint
DROP INDEX "migration_financial";--> statement-breakpoint
DROP INDEX "archive_identity";--> statement-breakpoint
DROP INDEX "migration_segment";--> statement-breakpoint
ALTER TABLE "archive_record" ADD COLUMN "undone_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "migration_run" ADD COLUMN "created" jsonb;--> statement-breakpoint
ALTER TABLE "migration_run" ADD COLUMN "undone_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "migration_run" ADD COLUMN "undone_by" text;--> statement-breakpoint
ALTER TABLE "migration_run" ADD COLUMN "undo_reason" text;--> statement-breakpoint
ALTER TABLE "migration_opening" ADD CONSTRAINT "migration_opening_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_opening" ADD CONSTRAINT "migration_opening_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_run" ADD CONSTRAINT "migration_run_undone_by_user_id_fk" FOREIGN KEY ("undone_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "archive_property" ON "archive_record" USING btree ("property_id","category");--> statement-breakpoint
CREATE UNIQUE INDEX "migration_snapshot" ON "migration_run" USING btree ("snapshot") WHERE "migration_run"."undone_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "archive_identity" ON "archive_record" USING btree ("category","external") WHERE "archive_record"."undone_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "migration_segment" ON "migration_run" USING btree ("source_id","segment") WHERE "migration_run"."undone_at" is null;--> statement-breakpoint
ALTER TABLE "migration_run" ADD CONSTRAINT "migration_undone" CHECK (num_nonnulls("migration_run"."undone_at","migration_run"."undone_by","migration_run"."undo_reason") in (0,3));