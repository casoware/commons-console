CREATE TABLE "migration_source" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"name" text NOT NULL,
	"label" text NOT NULL,
	"kind" text NOT NULL,
	"digest" text NOT NULL,
	"bytes" integer NOT NULL,
	"storage_key" text NOT NULL,
	CONSTRAINT "migration_source_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "source_bytes" CHECK ("migration_source"."bytes">0)
);
--> statement-breakpoint
CREATE TABLE "roster_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"preview_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"row_number" integer NOT NULL,
	"decision" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "roster_preview" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source_id" uuid NOT NULL,
	"layout" jsonb NOT NULL,
	"fingerprint" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"controls" jsonb,
	"snapshot" text,
	"confirmed_by" text,
	"confirmed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "migration_source" ADD CONSTRAINT "migration_source_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_source" ADD CONSTRAINT "migration_source_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_decision" ADD CONSTRAINT "roster_decision_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_decision" ADD CONSTRAINT "roster_decision_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_decision" ADD CONSTRAINT "roster_decision_preview_id_roster_preview_id_fk" FOREIGN KEY ("preview_id") REFERENCES "public"."roster_preview"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_preview" ADD CONSTRAINT "roster_preview_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_preview" ADD CONSTRAINT "roster_preview_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_preview" ADD CONSTRAINT "roster_preview_source_id_migration_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."migration_source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_preview" ADD CONSTRAINT "roster_preview_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "migration_source_identity" ON "migration_source" USING btree ("digest","kind");--> statement-breakpoint
CREATE INDEX "migration_source_actor" ON "migration_source" USING btree ("actor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "roster_decision_revision" ON "roster_decision" USING btree ("preview_id","revision");--> statement-breakpoint
CREATE INDEX "roster_decision_actor" ON "roster_decision" USING btree ("actor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "roster_layout" ON "roster_preview" USING btree ("source_id","fingerprint");--> statement-breakpoint
CREATE INDEX "roster_operator" ON "roster_preview" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "roster_confirmation" ON "roster_preview" USING btree ("confirmed_by");