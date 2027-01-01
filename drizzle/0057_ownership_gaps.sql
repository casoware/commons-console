CREATE TABLE "form_alert" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "shared_address" (
	"address" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	CONSTRAINT "shared_address_lower" CHECK ("shared_address"."address"=lower("shared_address"."address"))
);
--> statement-breakpoint
CREATE TABLE "recorded_instrument_link" (
	"instrument_id" uuid NOT NULL,
	"refers_to_id" uuid NOT NULL,
	"run_id" uuid,
	CONSTRAINT "recorded_instrument_link_instrument_id_refers_to_id_pk" PRIMARY KEY("instrument_id","refers_to_id"),
	CONSTRAINT "instrument_link_other" CHECK ("recorded_instrument_link"."instrument_id"<>"recorded_instrument_link"."refers_to_id")
);
--> statement-breakpoint
CREATE TABLE "ownership_name" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"property_id" uuid,
	"name" text NOT NULL,
	"other" text NOT NULL,
	"name_key" text NOT NULL,
	"same" boolean NOT NULL,
	"run_id" uuid,
	CONSTRAINT "ownership_name_once" UNIQUE NULLS NOT DISTINCT("property_id","name_key"),
	CONSTRAINT "ownership_name_alias" CHECK ("ownership_name"."same" or "ownership_name"."property_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "title_transfer_source" DROP CONSTRAINT "title_source_dated";--> statement-breakpoint
ALTER TABLE "title_transfer_source" ADD COLUMN "deed_on" date;--> statement-breakpoint
ALTER TABLE "title_transfer_source" ADD COLUMN "stated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "title_transfer" ADD COLUMN "position" integer;--> statement-breakpoint
ALTER TABLE "publication" ADD COLUMN "notify" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "form_alert" ADD CONSTRAINT "form_alert_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_alert" ADD CONSTRAINT "form_alert_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_address" ADD CONSTRAINT "shared_address_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument_link" ADD CONSTRAINT "recorded_instrument_link_instrument_id_recorded_instrument_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."recorded_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument_link" ADD CONSTRAINT "recorded_instrument_link_refers_to_id_recorded_instrument_id_fk" FOREIGN KEY ("refers_to_id") REFERENCES "public"."recorded_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument_link" ADD CONSTRAINT "recorded_instrument_link_run_id_migration_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."migration_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_name" ADD CONSTRAINT "ownership_name_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_name" ADD CONSTRAINT "ownership_name_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_name" ADD CONSTRAINT "ownership_name_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_name" ADD CONSTRAINT "ownership_name_run_id_migration_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."migration_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "form_alert_once" ON "form_alert" USING btree ("submission_id","user_id");--> statement-breakpoint
CREATE INDEX "instrument_link_target" ON "recorded_instrument_link" USING btree ("refers_to_id");--> statement-breakpoint
CREATE INDEX "instrument_link_run" ON "recorded_instrument_link" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "ownership_name_run" ON "ownership_name" USING btree ("run_id");--> statement-breakpoint
ALTER TABLE "title_transfer_source" ADD CONSTRAINT "title_source_dated" CHECK (num_nonnulls("title_transfer_source"."recorded_on","title_transfer_source"."deed_on","title_transfer_source"."closed_on")>0);--> statement-breakpoint
-- Hand-written. Keep at the end of this file.
-- A file with a column for the kind of transfer stated it. What its rows say now
-- outranks the guesses of files without one.
UPDATE "title_transfer_source" s SET "stated"=true FROM "migration_run" r
 WHERE r."id"=s."run_id" AND NOT s."chosen" AND r."options"->'plan'->'mapping' ? 'transferKind';--> statement-breakpoint
-- A document can refer to several others. The one reference of each moves over.
INSERT INTO "recorded_instrument_link" ("instrument_id","refers_to_id","run_id")
 SELECT "id","related_id","run_id" FROM "recorded_instrument" WHERE "related_id" IS NOT NULL AND "related_id"<>"id";--> statement-breakpoint
UPDATE "recorded_instrument" SET "related_id"=NULL WHERE "related_id" IS NOT NULL;
-- End of the hand-written part.
