CREATE TABLE "mail_search" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"words" text NOT NULL,
	"folder" text NOT NULL,
	"tag" text,
	"mailbox_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "as_homeowner" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_search" ADD CONSTRAINT "mail_search_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_search" ADD CONSTRAINT "mail_search_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mail_search_name_idx" ON "mail_search" USING btree ("user_id","name");--> statement-breakpoint
CREATE INDEX "mail_search_mailbox_idx" ON "mail_search" USING btree ("mailbox_id");--> statement-breakpoint
-- ---- Written by hand ----
-- Nobody acts for one office alone any more. Whoever did, and whoever chose to
-- start that way, acts for all of their offices together from now on.
UPDATE "session_office" SET "office_id" = NULL WHERE "office_id" IS NOT NULL;
--> statement-breakpoint
UPDATE "personal_setting" SET "acting_as" = 'every', "office_id" = NULL WHERE "acting_as" = 'office';
