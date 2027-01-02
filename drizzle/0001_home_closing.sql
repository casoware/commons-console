CREATE TABLE "home_closing" (
	"submission_id" uuid PRIMARY KEY NOT NULL,
	"property_id" uuid,
	"expected_on" date,
	"reporter" text,
	"contact" text,
	"phone" text,
	"buyers" text,
	"notes" text,
	"matter_id" uuid,
	"recorded_by" text,
	"office_id" uuid,
	"outcome" text,
	"closed_on" date,
	"ask_on" date,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "home_closing_recorded" CHECK ("home_closing"."recorded_by" is null or num_nonnulls("home_closing"."property_id","home_closing"."expected_on","home_closing"."reporter")=3),
	CONSTRAINT "home_closing_reporter" CHECK ("home_closing"."reporter" in ('title','seller','buyer','attorney','other')),
	CONSTRAINT "home_closing_outcome" CHECK (coalesce("home_closing"."outcome" in ('closed','off'),true) and ("home_closing"."closed_on" is not null)=("home_closing"."outcome" is not distinct from 'closed'))
);
--> statement-breakpoint
ALTER TABLE "closing_check" ALTER COLUMN "evidence_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "form_submission" ALTER COLUMN "revision_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "home_closing" ADD CONSTRAINT "home_closing_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_closing" ADD CONSTRAINT "home_closing_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_closing" ADD CONSTRAINT "home_closing_matter_id_matter_id_fk" FOREIGN KEY ("matter_id") REFERENCES "public"."matter"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_closing" ADD CONSTRAINT "home_closing_recorded_by_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_closing" ADD CONSTRAINT "home_closing_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "home_closing_property" ON "home_closing" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "home_closing_matter" ON "home_closing" USING btree ("matter_id");