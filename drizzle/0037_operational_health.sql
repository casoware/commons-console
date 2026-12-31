CREATE TABLE "backup_report" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	"kind" text NOT NULL,
	"at" timestamp (3) with time zone NOT NULL,
	"verified" boolean NOT NULL,
	"next_due" date,
	"manifest" text,
	CONSTRAINT "backup_manifest" CHECK (not "backup_report"."verified" or ("backup_report"."next_due" is not null and "backup_report"."manifest" is not null and "backup_report"."manifest" ~ '^[a-f0-9]{64}$'))
);
--> statement-breakpoint
CREATE TABLE "job_health" (
	"name" text PRIMARY KEY NOT NULL,
	"succeeded_at" timestamp (3) with time zone,
	"failed_at" timestamp (3) with time zone,
	"failures" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recovery_contact" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	"area" text NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "backup_report" ADD CONSTRAINT "backup_report_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recovery_contact" ADD CONSTRAINT "recovery_contact_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recovery_contact" ADD CONSTRAINT "recovery_contact_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_latest" ON "backup_report" USING btree ("kind","at");--> statement-breakpoint
CREATE INDEX "contact_coverage" ON "recovery_contact" USING btree ("area","created_at");--> statement-breakpoint
CREATE INDEX "contact_person" ON "recovery_contact" USING btree ("user_id");