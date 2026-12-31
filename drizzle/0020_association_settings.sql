CREATE TABLE "association" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"administrator_id" text NOT NULL,
	"accepted_at" timestamp with time zone,
	"revision" integer DEFAULT 0 NOT NULL,
	"legal_name" text,
	"display_name" text,
	"logo_key" text,
	"contact_address" text,
	"contact_email" text,
	"remittance_address" text,
	"timezone" text DEFAULT 'America/New_York' NOT NULL,
	"fiscal_end_month" integer,
	"fiscal_end_day" integer,
	"officer_directory" text,
	"notice_channels" text[] DEFAULT '{}' NOT NULL,
	"assessment_cents" integer,
	"issue_date" date,
	"due_date" date,
	CONSTRAINT "association_singleton" CHECK ("association"."singleton"),
	CONSTRAINT "association_fiscal" CHECK (("association"."fiscal_end_month" IS NULL AND "association"."fiscal_end_day" IS NULL) OR
 ("association"."fiscal_end_month" IS NOT NULL AND "association"."fiscal_end_day" IS NOT NULL AND make_date(2001,"association"."fiscal_end_month","association"."fiscal_end_day") IS NOT NULL)),
	CONSTRAINT "association_billing" CHECK ("association"."assessment_cents">0 AND "association"."issue_date"<="association"."due_date")
);
--> statement-breakpoint
ALTER TABLE "association" ADD CONSTRAINT "association_administrator_id_user_id_fk" FOREIGN KEY ("administrator_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;