CREATE TABLE "notice_choice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"notice" text NOT NULL,
	"mailbox_id" uuid,
	"app" boolean NOT NULL,
	"email" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notice_choice_once" UNIQUE NULLS NOT DISTINCT("user_id","notice","mailbox_id")
);
--> statement-breakpoint
CREATE TABLE "notice_default" (
	"notice" text PRIMARY KEY NOT NULL,
	"app" boolean NOT NULL,
	"email" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "personal_setting" (
	"user_id" text PRIMARY KEY NOT NULL,
	"acting_as" text DEFAULT 'personal' NOT NULL,
	"office_id" uuid,
	"inbox_mailbox_id" uuid,
	"inbox_folder" text DEFAULT 'open' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "personal_setting_office" CHECK (("personal_setting"."acting_as"='office')=("personal_setting"."office_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "notice_choice" ADD CONSTRAINT "notice_choice_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_choice" ADD CONSTRAINT "notice_choice_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_default" ADD CONSTRAINT "notice_default_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_setting" ADD CONSTRAINT "personal_setting_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_setting" ADD CONSTRAINT "personal_setting_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_setting" ADD CONSTRAINT "personal_setting_inbox_mailbox_id_mailbox_id_fk" FOREIGN KEY ("inbox_mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notice_choice_mailbox_idx" ON "notice_choice" USING btree ("mailbox_id");--> statement-breakpoint
CREATE INDEX "notice_default_editor_idx" ON "notice_default" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "personal_setting_office_idx" ON "personal_setting" USING btree ("office_id");--> statement-breakpoint
CREATE INDEX "personal_setting_mailbox_idx" ON "personal_setting" USING btree ("inbox_mailbox_id");--> statement-breakpoint
-- Hand-written from here. What people turned off for the shared mailboxes stays
-- off. Everybody else keeps the notices as they are, without a row.
INSERT INTO "notice_choice" ("user_id", "notice", "app", "email")
SELECT p."user_id", c."notice", false, false
FROM "mail_person" p
CROSS JOIN LATERAL (VALUES
	('mail.new', p."notify_new"),
	('mail.assigned', p."notify_assigned"),
	('mail.followed', p."notify_followed")
) c("notice", "wanted")
WHERE NOT c."wanted";
