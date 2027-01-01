CREATE TABLE "form_quarantine" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nonce" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"receipt_email" text NOT NULL,
	"answers" jsonb NOT NULL,
	"reasons" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "form_quarantine_nonce_unique" UNIQUE("nonce"),
	CONSTRAINT "form_quarantine_reasons" CHECK (cardinality("form_quarantine"."reasons")>0)
);
--> statement-breakpoint
CREATE TABLE "form_quarantine_file" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quarantine_id" uuid NOT NULL,
	"field" uuid NOT NULL,
	"name" text NOT NULL,
	"storage_key" text NOT NULL,
	"byte_count" integer NOT NULL,
	"content_type" text NOT NULL,
	"sha256" text NOT NULL,
	CONSTRAINT "form_quarantine_file_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "protection_setting" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"limits" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_by" text,
	CONSTRAINT "protection_setting_singleton" CHECK ("protection_setting"."singleton")
);
--> statement-breakpoint
ALTER TABLE "form_quarantine" ADD CONSTRAINT "form_quarantine_revision_id_publication_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."publication"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_quarantine_file" ADD CONSTRAINT "form_quarantine_file_quarantine_id_form_quarantine_id_fk" FOREIGN KEY ("quarantine_id") REFERENCES "public"."form_quarantine"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "protection_setting" ADD CONSTRAINT "protection_setting_changed_by_user_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "form_quarantine_revision_idx" ON "form_quarantine" USING btree ("revision_id","created_at");--> statement-breakpoint
CREATE INDEX "form_quarantine_age_idx" ON "form_quarantine" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "form_quarantine_file_idx" ON "form_quarantine_file" USING btree ("quarantine_id");--> statement-breakpoint
-- Hand-written from here. Add it again after generating this file anew.
-- The one row of the request limits. Nobody has changed any yet.
INSERT INTO "protection_setting" ("singleton") VALUES (true) ON CONFLICT DO NOTHING;
